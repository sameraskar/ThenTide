'use client';

import { use, useEffect, useState } from 'react';
import Link from 'next/link';

import { PageHeader } from '@/components/page/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Heading, Text } from '@/components/ui/Text';
import {
  getGroupCapsuleOverview,
  proposeContractVersion,
  acceptContractVersion,
  type GroupCapsuleOverview,
} from '@/features/groups/groupApi';
import type {
  ContractVersion,
  OpeningHorizon,
  ContractVisibility,
  ContributionType,
} from '@/domain/contract/types';
import { printContract } from '@/domain/contract/printer';
import { getGroupErrorMessage } from '@/features/groups/errors';
import { messageFor } from '@/lib/errors';

interface PageProps {
  params: Promise<{ id: string }>;
}

const HORIZON_OPTIONS: { value: OpeningHorizon; label: string }[] = [
  { value: 'P30D', label: '30 Days' },
  { value: 'P6M', label: '6 Months' },
  { value: 'P1Y', label: '1 Year' },
  { value: 'P3Y', label: '3 Years' },
  { value: 'P5Y', label: '5 Years' },
];

const VISIBILITY_OPTIONS: { value: ContractVisibility; label: string }[] = [
  { value: 'GROUP_PRIVATE', label: 'Group-private' },
  { value: 'PUBLIC_ON_OPENING', label: 'Public on opening' },
];

const CONTRIBUTION_TYPES: ContributionType[] = [
  'text',
  'prediction',
  'photo',
  'source_link',
  'video_link',
];

const CONTRIBUTION_TYPE_LABELS: Record<ContributionType, string> = {
  text: 'Text notes',
  prediction: 'Expectations',
  photo: 'Photos',
  source_link: 'Source links',
  video_link: 'Video links',
};

export default function GroupContractPage({ params }: PageProps) {
  const { id } = use(params);

  const [capsule, setCapsule] = useState<GroupCapsuleOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Propose terms form state
  const [showProposeForm, setShowProposeForm] = useState(false);
  const [newHorizon, setNewHorizon] = useState<OpeningHorizon>('P1Y');
  const [newVisibility, setNewVisibility] = useState<ContractVisibility>('GROUP_PRIVATE');
  const [newTypes, setNewTypes] = useState<ContributionType[]>([]);

  async function loadData() {
    const res = await getGroupCapsuleOverview(id);
    if (res.ok && res.value) {
      setCapsule(res.value);
      if (res.value.in_force_contract) {
        setNewHorizon(res.value.in_force_contract.opening_horizon);
        setNewVisibility(res.value.in_force_contract.visibility);
        setNewTypes([...res.value.in_force_contract.allowed_types]);
      }
    }
    setLoading(false);
  }

  useEffect(() => {
    loadData();
  }, [id]);

  function toggleType(type: ContributionType) {
    if (newTypes.includes(type)) {
      if (newTypes.length === 1) return;
      setNewTypes(newTypes.filter((t) => t !== type));
    } else {
      setNewTypes([...newTypes, type]);
    }
  }

  async function handlePropose(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    const res = await proposeContractVersion({
      capsuleId: id,
      openingHorizon: newHorizon,
      visibility: newVisibility,
      allowedTypes: newTypes,
    });

    if (!res.ok) {
      setErrorMsg(getGroupErrorMessage(res.error.code, messageFor(res.error.code)));
    } else {
      setSuccessMsg(`Proposed contract version ${res.value.version} successfully.`);
      setShowProposeForm(false);
      await loadData();
    }
    setSubmitting(false);
  }

  async function handleAcceptPending(version: number) {
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    const res = await acceptContractVersion(id, version);
    if (!res.ok) {
      setErrorMsg(getGroupErrorMessage(res.error.code, messageFor(res.error.code)));
    } else {
      setSuccessMsg(
        res.value.inForce
          ? `Accepted! Version ${version} is now in force.`
          : `Accepted version ${version}. Awaiting other members.`
      );
      await loadData();
    }
    setSubmitting(false);
  }

  if (loading) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center">
        <Text tone="muted">Loading contract...</Text>
      </div>
    );
  }

  if (!capsule) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center">
        <Text tone="muted">Group capsule not found or access denied.</Text>
      </div>
    );
  }

  const isCreator = capsule.is_owner;
  const canPropose =
    isCreator &&
    capsule.status === 'FILLING' &&
    !capsule.pending_contract;

  const inForceContract = capsule.in_force_contract;
  let printedContract = null;

  if (inForceContract) {
    const contractVersion: ContractVersion = {
      schema: 'tt-contract/1',
      version: inForceContract.version,
      fillingPeriod: inForceContract.filling_period,
      sealingDeadline: inForceContract.sealing_deadline,
      openingHorizon: inForceContract.opening_horizon,
      visibility: inForceContract.visibility,
      allowedTypes: inForceContract.allowed_types,
      linkedEventId: inForceContract.linked_event_id,
      earlyOpeningRule: 'UNANIMOUS_ACCEPTED_MEMBERS',
    };

    printedContract = printContract(contractVersion, {
      sealedAt: capsule.sealed_at ? new Date(capsule.sealed_at) : null,
      opensAt: capsule.opens_at ? new Date(capsule.opens_at) : null,
    });
  }

  return (
    <div className="max-w-3xl mx-auto px-4 py-8 space-y-8">
      <div>
        <Link
          href={`/groups/${id}`}
          className="text-sm text-[var(--color-secondary-text)] hover:text-[var(--color-teal)] transition-colors inline-block mb-3"
        >
          ← Back to capsule
        </Link>
        <PageHeader
          eyebrow="Contract"
          title="Capsule Contract Terms"
          description={`Binding terms and lifecycle agreement for ${capsule.title}.`}
        />
      </div>

      {errorMsg && (
        <Card className="border-danger">
          <Text className="text-danger">{errorMsg}</Text>
        </Card>
      )}

      {successMsg && (
        <Card className="border-success">
          <Text className="text-success">{successMsg}</Text>
        </Card>
      )}

      {/* Pending proposed version banner */}
      {capsule.pending_contract && (
        <Card padding="md" className="border-[var(--color-brass)] bg-[var(--color-surface)] space-y-4">
          <div className="flex justify-between items-start">
            <div>
              <Heading as="h3">Proposed Contract Version {capsule.pending_contract.version}</Heading>
              <Text tone="muted" className="text-sm">
                A change of terms has been proposed and requires acceptance from all accepted members before the deadline.
              </Text>
            </div>
            <span className="text-xs px-2 py-1 rounded bg-[var(--color-muted-surface)] font-semibold text-[var(--color-brass)]">
              Proposal Pending
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div>
              <Text tone="muted">Proposed Horizon:</Text>
              <Text className="font-medium">{capsule.pending_contract.opening_horizon}</Text>
            </div>
            <div>
              <Text tone="muted">Proposed Visibility:</Text>
              <Text className="font-medium">{capsule.pending_contract.visibility}</Text>
            </div>
          </div>

          <div className="pt-2">
            <Button
              type="button"
              variant="primary"
              onClick={() => handleAcceptPending(capsule.pending_contract!.version)}
              loading={submitting}
            >
              Accept Proposed Version {capsule.pending_contract.version}
            </Button>
          </div>
        </Card>
      )}

      {/* Human-readable printed contract */}
      {printedContract ? (
        <div className="space-y-6">
          <div className="flex justify-between items-center">
            <Heading as="h2">In-Force Contract (Version {inForceContract?.version})</Heading>
            {canPropose && !showProposeForm && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => setShowProposeForm(true)}
              >
                Propose Terms Change
              </Button>
            )}
          </div>

          {/* Form to propose terms change (Creator only, no deadline change) */}
          {showProposeForm && (
            <Card padding="md" className="space-y-4">
              <Heading as="h3">Propose Terms Change</Heading>
              <Text tone="muted" className="text-sm">
                Propose a new contract version. The sealing deadline cannot be changed after version 1 is confirmed.
              </Text>
              <form onSubmit={handlePropose} className="space-y-4">
                <div>
                  <Text className="font-medium">Opening Horizon</Text>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mt-2">
                    {HORIZON_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setNewHorizon(opt.value)}
                        className={`p-2 rounded border text-sm text-center ${
                          newHorizon === opt.value
                            ? 'border-[var(--color-teal)] bg-[var(--color-muted-surface)] font-medium'
                            : 'border-[var(--color-border)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <Text className="font-medium">Visibility</Text>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
                    {VISIBILITY_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setNewVisibility(opt.value)}
                        className={`p-2 rounded border text-sm text-center ${
                          newVisibility === opt.value
                            ? 'border-[var(--color-teal)] bg-[var(--color-muted-surface)] font-medium'
                            : 'border-[var(--color-border)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <Text className="font-medium">Allowed Contribution Types</Text>
                  <div className="grid grid-cols-2 gap-2 mt-2">
                    {CONTRIBUTION_TYPES.map((t) => (
                      <label key={t} className="flex items-center gap-2 text-sm cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newTypes.includes(t)}
                          onChange={() => toggleType(t)}
                          className="h-4 w-4 rounded border-[var(--color-border)] text-[var(--color-teal)]"
                        />
                        <span>{CONTRIBUTION_TYPE_LABELS[t] ?? t.replace('_', ' ')}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="flex justify-end gap-3 pt-2">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setShowProposeForm(false)}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" variant="primary" loading={submitting}>
                    Submit Proposal
                  </Button>
                </div>
              </form>
            </Card>
          )}

          {/* Render printed sections */}
          <div className="space-y-4">
            {printedContract.sections.map((section, idx) => (
              <Card key={idx} padding="md" className="space-y-2">
                <Heading as="h3">{section.title}</Heading>
                <ul className="space-y-1">
                  {section.lines.map((line, lIdx) => (
                    <li key={lIdx} className="text-sm text-[var(--color-ink)]">
                      {line}
                    </li>
                  ))}
                </ul>
              </Card>
            ))}
          </div>
        </div>
      ) : (
        <Card padding="md" className="text-center">
          <Text tone="muted">Contract has not been confirmed yet.</Text>
        </Card>
      )}
    </div>
  );
}
