import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import PrivacyPage from './privacy/page';
import TermsPage from './terms/page';

describe('temporary legal notices', () => {
  it('renders the approved temporary Privacy Policy copy without making unsupported claims', () => {
    render(<PrivacyPage />);

    expect(screen.getByRole('heading', { name: 'Privacy Policy' })).toBeInTheDocument();
    expect(screen.getByText('Temporary notice')).toBeInTheDocument();
    expect(screen.getByText('ThenTide is currently an experimental MVP developed for demonstration and competition purposes. The application is not yet a public production service. Any information submitted during this demonstration may be processed by the services required to operate the application.')).toBeInTheDocument();
    expect(screen.getByText('This is a temporary privacy notice, not the complete Privacy Policy. A comprehensive Privacy Policy describing data collection, processing, storage, retention, and user rights will be published before the public beta or production launch.')).toBeInTheDocument();
  });

  it('renders the approved temporary Terms of Service copy', () => {
    render(<TermsPage />);

    expect(screen.getByRole('heading', { name: 'Terms of Service' })).toBeInTheDocument();
    expect(screen.getByText('Temporary notice')).toBeInTheDocument();
    expect(screen.getByText('ThenTide is currently an experimental MVP developed for demonstration and competition purposes. The application is provided as-is, may contain incomplete functionality, and is not yet a public production service.')).toBeInTheDocument();
    expect(screen.getByText('This is a temporary notice, not the complete Terms of Service. Full Terms of Service covering account use, user responsibilities, intellectual property, service availability, and other applicable conditions will be published before the public beta or production launch.')).toBeInTheDocument();
  });
});
