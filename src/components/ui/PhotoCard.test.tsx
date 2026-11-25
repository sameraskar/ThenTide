import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PhotoCard } from './PhotoCard';
import { Heading, Text } from './Text';

describe('PhotoCard', () => {
  it('renders the image with its alt text, title, caption and mono metadata', () => {
    render(
      <PhotoCard
        src="/sample/stadium.jpg"
        alt="Stadium crowd under floodlights before kickoff"
        title="The 2026 Cup Final"
        caption="Capture your view of it before, during and after."
        meta={<time dateTime="2026-12-20">20 Dec 2026</time>}
      />,
    );
    expect(screen.getByRole('img', { name: 'Stadium crowd under floodlights before kickoff' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'The 2026 Cup Final' })).toHaveClass('font-display');
    expect(screen.getByText('20 Dec 2026').parentElement).toHaveClass('font-mono');
    expect(screen.getByRole('article')).toHaveClass('rounded-card', 'border', 'shadow-card');
  });

  it('renders alt="" only when explicitly decorative', () => {
    const { container } = render(<PhotoCard src="/sample/texture.jpg" decorative />);
    const img = container.querySelector('img');
    expect(img).toHaveAttribute('alt', '');
    expect(screen.queryByRole('img')).toBeNull();
  });
});

describe('Text and Heading roles (Req 18.6)', () => {
  it('maps roles to the three families and keeps the semantic element', () => {
    render(
      <>
        <Heading as="h1" variant="display">
          Today becomes part of tomorrow
        </Heading>
        <Text>Body copy</Text>
        <Text variant="meta" as="time" dateTime="2026-01-01">
          1 Jan 2026
        </Text>
      </>,
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveClass('font-display', 'text-display');
    expect(screen.getByText('Body copy').tagName).toBe('P');
    expect(screen.getByText('Body copy')).toHaveClass('font-sans', 'text-body');
    const time = screen.getByText('1 Jan 2026');
    expect(time.tagName).toBe('TIME');
    expect(time).toHaveClass('font-mono', 'text-meta');
  });
});
