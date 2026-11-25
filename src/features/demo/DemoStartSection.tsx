'use client';

// src/features/demo/DemoStartSection.tsx
// Interactive Demo Start component with Turnstile CAPTCHA and capacity error handling
// Requirements: 2.21, 20.7, 20.22, 20.23, 20.24

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { TurnstileWidget } from '@/components/auth/TurnstileWidget';
import { useCaptcha } from '@/features/auth/useCaptcha';
import { Button } from '@/components/ui/Button';
import { LinkButton } from '@/components/ui/LinkButton';
import { Text } from '@/components/ui/Text';
import { startDemoSession } from './demoApi';
import { DEMO_ERROR_CODES } from '@/domain/demo/types';

export function DemoStartSection() {
  const router = useRouter();
  const captcha = useCaptcha();
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isAtCapacity, setIsAtCapacity] = useState(false);

  async function handleStart() {
    if (!captcha.configured || !captcha.ready) return; // fail closed; the server (startDemoSession, Supabase Auth) enforces the token as well
    setSubmitting(true);
    setErrorMessage(null);
    setIsAtCapacity(false);

    const token = captcha.consume();

    try {
      const res = await startDemoSession(token || undefined);
      if (!res.ok) {
        if (res.error?.code === DEMO_ERROR_CODES.CAPACITY) {
          setIsAtCapacity(true);
          setErrorMessage('The interactive demo is currently at capacity. The read-only Showcase remains available.');
        } else {
          setErrorMessage(res.error?.message || 'Failed to start demo sandbox. Please try again.');
        }
        captcha.reset();
        return;
      }

      if (res.value?.sandboxId) {
        router.push(`/demo/session/${res.value.sandboxId}`);
      }
    } catch {
      setErrorMessage('An unexpected error occurred while starting the demo.');
      captcha.reset();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex flex-col gap-4 max-w-md">
      {/* Like the auth forms: the widget always renders; without a site key it shows "CAPTCHA is not configured" and loads nothing (fail closed). */}
      <div className="my-2">
        <TurnstileWidget {...captcha.widgetProps} />
      </div>

      {!captcha.configured && (
        <Text id="demo-captcha-unavailable" tone="accent" className="text-sm font-medium">
          The interactive demo is unavailable: CAPTCHA is not configured. The read-only Showcase remains available.
        </Text>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="p-3 rounded-control border border-danger bg-surface-alt text-text text-sm flex flex-col gap-2"
        >
          <Text tone="accent" className="font-medium text-sm">{errorMessage}</Text>
          {isAtCapacity && (
            <LinkButton href="/demo/showcase" variant="primary" icon="compass">
              View Showcase Demo
            </LinkButton>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button
          onClick={handleStart}
          disabled={submitting || !captcha.configured || !captcha.ready}
          aria-describedby={captcha.configured ? undefined : 'demo-captcha-unavailable'}
          variant="primary"
          icon="timeline"
        >
          {submitting ? 'Starting Sandbox…' : 'Start Interactive Sandbox'}
        </Button>
      </div>

      <Text tone="muted" className="text-xs">
        No email or sign-up required. A temporary demo session identity will be provided. Sandboxes expire after 24 hours.
      </Text>
    </div>
  );
}
