import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  DEMO_MEDIA_ASSETS,
  getCapsuleMedia,
  getEventMedia,
  getShowcaseSectionMedia,
} from './demoMedia';

const root = process.cwd();
const publicDemoDir = path.join(root, 'public', 'demo');
const attributionPath = path.join(root, 'assets', 'demo', 'ATTRIBUTION.md');

describe('demoMedia local WebP assets & attribution', () => {
  const attributionText = fs.readFileSync(attributionPath, 'utf-8');
  const filesOnDisk = fs.readdirSync(publicDemoDir).filter((f) => f.endsWith('.webp')).sort();

  it('every DEMO_MEDIA_ASSETS entry exists under public/demo/ as a valid WebP > 1024 bytes', () => {
    const entries = Object.values(DEMO_MEDIA_ASSETS);
    expect(entries.length).toBe(9);

    for (const asset of entries) {
      expect(asset.src.startsWith('/demo/')).toBe(true);
      expect(asset.alt.length).toBeGreaterThan(10);
      expect(asset.credit.length).toBeGreaterThan(5);

      const fileName = asset.src.replace(/^\/demo\//, '');
      const fullPath = path.join(publicDemoDir, fileName);
      expect(fs.existsSync(fullPath)).toBe(true);

      const buf = fs.readFileSync(fullPath);
      expect(buf.byteLength).toBeGreaterThan(1024);
      expect(buf.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(buf.subarray(8, 12).toString('ascii')).toBe('WEBP');
    }
  });

  it('every public/demo/*.webp file is referenced in assets/demo/ATTRIBUTION.md', () => {
    expect(filesOnDisk.length).toBe(9);
    for (const file of filesOnDisk) {
      expect(attributionText).toContain(file);
    }
  });

  it('resolves showcase, template, and fallback capsule/event/section media deterministically', () => {
    expect(getCapsuleMedia({ id: 'c0000001-0000-0000-0000-000000000001' }).src).toBe('/demo/space_observatory.webp');
    expect(getCapsuleMedia({ id: 'c0000001-0000-0000-0000-000000000003' }).src).toBe('/demo/kelp_forest.webp');
    expect(getCapsuleMedia({ title: 'Cloned Coastal Kelp Canopy Baseline' }).src).toBe('/demo/kelp_forest.webp');
    expect(getCapsuleMedia({ title: 'Cloned Interactive Team Retrospective' }).src).toBe('/demo/team_collaboration.webp');
    expect(getEventMedia({ slug: 'demo-orbital-rendezvous-1234abcd' }).src).toBe('/demo/orbital_rendezvous.webp');
    expect(getEventMedia({ slug: 'demo-urban-microgrid-commons-2026' }).src).toBe('/demo/urban_skyline.webp');
    expect(getShowcaseSectionMedia('annual_record').src).toBe('/demo/archival_journal.webp');
  });
});
