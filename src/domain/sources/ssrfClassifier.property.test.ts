// src/domain/sources/ssrfClassifier.property.test.ts
// Property tests for SSRF classifier and URL policy (Task 23.5)
// Validates: Property 17 (Requirements 11.12, 23.25) & Property 18 (Requirements 11.5, 11.10)

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  classifyIp,
  evaluateSourceUrlPolicy,
  isLocalhostName,
  parseIPv4,
  parseIPv6,
} from './ssrfClassifier';
import { validateSourceUrl, validateFetchPolicy } from '@/domain/validation';

describe('Property 17: SSRF address classifier', () => {
  it('prohibits all IPv4 loopback (127.0.0.0/8) and unspecified (0.0.0.0/8) addresses', () => {
    fc.assert(
      fc.property(fc.nat({ max: 255 }), fc.nat({ max: 255 }), fc.nat({ max: 255 }), (b, c, d) => {
        expect(classifyIp(`127.${b}.${c}.${d}`)).toBe('prohibited');
        expect(classifyIp(`0.${b}.${c}.${d}`)).toBe('prohibited');
      }),
      { numRuns: 100 }
    );
  });

  it('prohibits all RFC 1918 private IPv4 addresses (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16)', () => {
    fc.assert(
      fc.property(
        fc.nat({ max: 255 }),
        fc.nat({ max: 255 }),
        fc.nat({ max: 255 }),
        fc.integer({ min: 16, max: 31 }),
        (b, c, d, sub172) => {
          expect(classifyIp(`10.${b}.${c}.${d}`)).toBe('prohibited');
          expect(classifyIp(`192.168.${c}.${d}`)).toBe('prohibited');
          expect(classifyIp(`172.${sub172}.${c}.${d}`)).toBe('prohibited');
        }
      ),
      { numRuns: 100 }
    );
  });

  it('prohibits link-local (169.254.0.0/16), CGNAT (100.64.0.0/10), multicast, and broadcast', () => {
    fc.assert(
      fc.property(
        fc.nat({ max: 255 }),
        fc.nat({ max: 255 }),
        fc.integer({ min: 64, max: 127 }),
        (c, d, cgnatSub) => {
          expect(classifyIp(`169.254.${c}.${d}`)).toBe('prohibited');
          expect(classifyIp(`100.${cgnatSub}.${c}.${d}`)).toBe('prohibited');
          expect(classifyIp(`224.${c}.${d}.1`)).toBe('prohibited');
          expect(classifyIp('255.255.255.255')).toBe('prohibited');
        }
      ),
      { numRuns: 100 }
    );
  });

  it('prohibits IPv6 loopback, link-local, unique-local, multicast, documentation, and NAT64/mapped forms of prohibited IPv4', () => {
    expect(classifyIp('::1')).toBe('prohibited');
    expect(classifyIp('::')).toBe('prohibited');
    expect(classifyIp('fc00::1')).toBe('prohibited');
    expect(classifyIp('fd12:3456:789a::1')).toBe('prohibited');
    expect(classifyIp('fe80::1')).toBe('prohibited');
    expect(classifyIp('ff02::1')).toBe('prohibited');
    expect(classifyIp('2001:db8::1')).toBe('prohibited');

    // IPv4-mapped of 127.0.0.1 and 10.0.0.1
    expect(classifyIp('::ffff:127.0.0.1')).toBe('prohibited');
    expect(classifyIp('::ffff:10.0.0.1')).toBe('prohibited');
    // NAT64 of private IPv4
    expect(classifyIp('64:ff9b::192.168.1.1')).toBe('prohibited');
    // 6to4 of loopback (127.0.0.1 -> 7f00:0001)
    expect(classifyIp('2002:7f00:0001::')).toBe('prohibited');
    // Teredo
    expect(classifyIp('2001:0000::1')).toBe('prohibited');
  });

  it('permits standard public IPv4 and IPv6 addresses', () => {
    const publicIps = [
      '8.8.8.8',
      '1.1.1.1',
      '93.184.216.34',
      '151.101.1.69',
      '2606:4700:4700::1111',
      '2001:4860:4860::8888',
      '::ffff:8.8.8.8',
      '64:ff9b::8.8.8.8',
    ];
    for (const ip of publicIps) {
      expect(classifyIp(ip)).toBe('allowed');
    }
  });

  it('fails closed and prohibits any malformed address string', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 50 }), (s) => {
        if (!parseIPv4(s) && !parseIPv6(s)) {
          expect(classifyIp(s)).toBe('prohibited');
        }
      }),
      { numRuns: 100 }
    );
  });
});

describe('Property 18: Source URL policy', () => {
  it('rejects empty input with code empty', () => {
    expect(validateSourceUrl('')).toBe('empty');
    expect(evaluateSourceUrlPolicy('').code).toBe('empty');
  });

  it('rejects URLs longer than 2,048 characters with code too_long', () => {
    const longPath = 'a'.repeat(2045);
    const longUrl = `https://example.com/${longPath}`;
    expect(longUrl.length).toBeGreaterThan(2048);
    expect(validateSourceUrl(longUrl)).toBe('too_long');
    expect(evaluateSourceUrlPolicy(longUrl).code).toBe('too_long');
  });

  it('rejects non-http and non-https schemes with code scheme', () => {
    const invalidSchemes = [
      'ftp://example.com/file.txt',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'data:text/html,<h1>test</h1>',
      'blob:https://example.com/1234',
      'ws://example.com/socket',
    ];
    for (const u of invalidSchemes) {
      expect(validateSourceUrl(u)).toBe('scheme');
      expect(evaluateSourceUrlPolicy(u).code).toBe('scheme');
    }
  });

  it('rejects embedded user credentials with code credentials', () => {
    const withCreds = [
      'https://user:pass@example.com/article',
      'http://admin@example.com/secret',
      'https://:password@example.com/',
      'http://user:@example.com/',
    ];
    for (const u of withCreds) {
      expect(validateSourceUrl(u)).toBe('credentials');
      expect(evaluateSourceUrlPolicy(u).code).toBe('credentials');
    }
  });

  it('accepts well-formed absolute http and https URLs without credentials up to 2048 chars', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('http', 'https'),
        fc.domain(),
        fc.string({ minLength: 0, maxLength: 30 }).map((s) => s.replace(/[^a-zA-Z0-9_-]/g, 'x')),
        (scheme, domain, path) => {
          const url = `${scheme}://${domain}/${path}`;
          if (url.length <= 2048) {
            expect(validateSourceUrl(url)).toBe('ok');
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  it('refuses explicit non-standard ports and localhost in fetch policy', () => {
    expect(validateFetchPolicy('http://example.com:8080/news')).toBe('port_refused');
    expect(validateFetchPolicy('https://example.com:8443/news')).toBe('port_refused');
    expect(validateFetchPolicy('http://localhost/news')).toBe('localhost_refused');
    expect(validateFetchPolicy('http://api.localhost/news')).toBe('localhost_refused');

    // Default or standard ports allowed
    expect(validateFetchPolicy('http://example.com/news')).toBe('allowed');
    expect(validateFetchPolicy('http://example.com:80/news')).toBe('allowed');
    expect(validateFetchPolicy('https://example.com/news')).toBe('allowed');
    expect(validateFetchPolicy('https://example.com:443/news')).toBe('allowed');
  });
});
