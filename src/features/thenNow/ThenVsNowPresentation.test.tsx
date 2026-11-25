// Residual fix 2: the client must not crash on the perspectives stored by the owner seeds (Req 13.3, 13.15, 13.20, 20.1).
// Canonical shape (design.md): { sourceRef: { type, id }, text, citationIds }.
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ThenVsNowPresentation } from './ThenVsNowPresentation';
import type { PresentationData } from './thenNowApi';

const base: PresentationData = {
  contribution_id: 'c0000003-0000-0000-0000-000000000002',
  capsule_id: 'b0000003-0000-0000-0000-000000000001',
  then: { id: 'c0000003-0000-0000-0000-000000000002', type: 'prediction', text_content: 'Our estimate was 80%.', created_at: '2026-01-01T00:00:00Z' },
  known_then: { status: 'ready', summary: [{ text: 'Seeded known-then text.', citationIds: [] }] },
  happened_later: { status: 'ready', paragraphs: [{ text: 'Seeded later text.', citationIds: [] }] },
  different_perspectives: [],
  bigger_picture: null,
  now: [],
  outcome: 'measurable',
  is_demo: true,
};

describe('ThenVsNowPresentation perspectives', () => {
  it('renders the seeded canonical perspectives with citation, AI-generated and Demo labels', () => {
    render(
      <ThenVsNowPresentation
        presentation={{
          ...base,
          different_perspectives: [
            { sourceRef: { type: 'contribution', id: 'c0000003-0000-0000-0000-000000000003' }, text: 'Exceeded expectations. Demo data.', citationIds: [] },
          ],
        }}
      />,
    );
    expect(screen.getByText('Exceeded expectations. Demo data.')).toBeInTheDocument();
    expect(screen.getByText(/Reference: contribution/)).toBeInTheDocument();
    expect(screen.getAllByText('AI-generated').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Demo').length).toBeGreaterThan(0);
    expect(screen.getByText('Demo data')).toBeInTheDocument();
  });

  it('does not throw on legacy {author, role, stance} entries without sourceRef or text', () => {
    const legacy = [{ author: 'Maya Chen', role: 'Systems Lead', stance: 'Exceeded expectations.' }] as unknown as PresentationData['different_perspectives'];
    expect(() => render(<ThenVsNowPresentation presentation={{ ...base, different_perspectives: legacy }} />)).not.toThrow();
    expect(screen.queryByText(/Reference:/)).toBeNull();
    expect(screen.getByText('4. Different perspectives')).toBeInTheDocument();
  });

  it('renders a perspective with a null sourceRef without a citation line', () => {
    render(<ThenVsNowPresentation presentation={{ ...base, different_perspectives: [{ sourceRef: null, text: 'No source here.' }] }} />);
    expect(screen.getByText('No source here.')).toBeInTheDocument();
    expect(screen.queryByText(/Reference:/)).toBeNull();
  });
});
