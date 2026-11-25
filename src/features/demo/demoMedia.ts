// src/features/demo/demoMedia.ts
// Curated, locally hosted WebP demonstration photography for Showcase and Interactive Sandbox.
// All assets reside under public/demo/ and are documented in assets/demo/ATTRIBUTION.md.

export interface DemoMediaAsset {
  src: string;
  alt: string;
  credit: string;
}

export const DEMO_MEDIA_ASSETS = {
  spaceObservatory: {
    src: '/demo/space_observatory.webp',
    alt: 'Radio telescope dish aimed at a clear night sky dotted with stars',
    credit: 'IRAM-gre (CC BY-SA 4.0)',
  },
  orbitalRendezvous: {
    src: '/demo/orbital_rendezvous.webp',
    alt: 'Crewed spacecraft approaching an orbital station above Earth limb',
    credit: 'Expedition 20 Crew, NASA (Public Domain)',
  },
  kelpForest: {
    src: '/demo/kelp_forest.webp',
    alt: 'Sunlight filtering through an underwater coastal kelp forest',
    credit: 'Peter Southwood (CC BY-SA 3.0)',
  },
  oceanReef: {
    src: '/demo/ocean_reef.webp',
    alt: 'Clear ocean water over a rocky marine reef and coastal ecosystem',
    credit: 'Kirt Edblom (CC BY-SA 2.0)',
  },
  solarMicrogrid: {
    src: '/demo/solar_microgrid.webp',
    alt: 'Aerial view of an array of community solar panels beside water infrastructure',
    credit: 'Saiphani02 (CC BY-SA 4.0)',
  },
  urbanSkyline: {
    src: '/demo/urban_skyline.webp',
    alt: 'Illuminated city skyline buildings reflected along the waterfront at dusk',
    credit: 'Acediscovery (CC BY 4.0)',
  },
  archivalJournal: {
    src: '/demo/archival_journal.webp',
    alt: 'Person writing dated entries inside an open notebook with a fountain pen',
    credit: 'Aaron Burden (CC0 1.0 Public Domain)',
  },
  teamCollaboration: {
    src: '/demo/team_collaboration.webp',
    alt: 'Small team collaborating around a workshop table with notebooks and notes',
    credit: 'ESA/ESERO Netherlands (CC BY 4.0)',
  },
  coastalHorizon: {
    src: '/demo/coastal_horizon.webp',
    alt: 'Coastal lighthouse path overlooking open ocean waves toward the horizon',
    credit: 'Ena Music (CC BY-SA 4.0)',
  },
} as const satisfies Record<string, DemoMediaAsset>;

const CAPSULE_MEDIA_BY_ID: Record<string, DemoMediaAsset> = {
  // Showcase capsules
  'c0000001-0000-0000-0000-000000000001': DEMO_MEDIA_ASSETS.spaceObservatory,
  'c0000001-0000-0000-0000-000000000002': DEMO_MEDIA_ASSETS.spaceObservatory,
  'c0000001-0000-0000-0000-000000000003': DEMO_MEDIA_ASSETS.kelpForest,
  'c0000001-0000-0000-0000-000000000004': DEMO_MEDIA_ASSETS.solarMicrogrid,
  'c0000004-0000-0000-0000-000000002026': DEMO_MEDIA_ASSETS.archivalJournal,
  // Template capsules
  'c0000004-0000-0000-0000-000000000001': DEMO_MEDIA_ASSETS.teamCollaboration,
  'c0000004-0000-0000-0000-000000000002': DEMO_MEDIA_ASSETS.coastalHorizon,
  'c0000004-0000-0000-0000-000000000003': DEMO_MEDIA_ASSETS.kelpForest,
  'c0000004-0000-0000-0000-000000000004': DEMO_MEDIA_ASSETS.archivalJournal,
};

const EVENT_MEDIA_BY_SLUG_PREFIX: Array<[string, DemoMediaAsset]> = [
  ['demo-mars-recovery-2026', DEMO_MEDIA_ASSETS.orbitalRendezvous],
  ['demo-kelp-reef-restoration-2026', DEMO_MEDIA_ASSETS.oceanReef],
  ['demo-urban-microgrid-commons-2026', DEMO_MEDIA_ASSETS.urbanSkyline],
  ['demo-orbital-rendezvous', DEMO_MEDIA_ASSETS.orbitalRendezvous],
  ['demo-kelp-baseline-survey', DEMO_MEDIA_ASSETS.kelpForest],
  ['demo-microgrid-stress-test', DEMO_MEDIA_ASSETS.solarMicrogrid],
];

export function getCapsuleMedia(input: {
  id?: string | null;
  title?: string | null;
  kind?: string | null;
}): DemoMediaAsset {
  const byId = input.id ? CAPSULE_MEDIA_BY_ID[input.id] : undefined;
  if (byId) {
    return byId;
  }

  const normalized = (input.title ?? '').toLowerCase();
  if (normalized.includes('deep space') || normalized.includes('mars') || normalized.includes('sample recovery')) {
    return DEMO_MEDIA_ASSETS.spaceObservatory;
  }
  if (normalized.includes('kelp') || normalized.includes('reef') || normalized.includes('coastal')) {
    return DEMO_MEDIA_ASSETS.kelpForest;
  }
  if (normalized.includes('microgrid') || normalized.includes('solar') || normalized.includes('energy')) {
    return DEMO_MEDIA_ASSETS.solarMicrogrid;
  }
  if (normalized.includes('retrospective') || normalized.includes('team')) {
    return DEMO_MEDIA_ASSETS.teamCollaboration;
  }
  if (normalized.includes('milestone') || normalized.includes('horizon')) {
    return DEMO_MEDIA_ASSETS.coastalHorizon;
  }
  if (normalized.includes('annual') || input.kind === 'personal') {
    return DEMO_MEDIA_ASSETS.archivalJournal;
  }
  return DEMO_MEDIA_ASSETS.coastalHorizon;
}

export function getEventMedia(input: {
  slug?: string | null;
  title?: string | null;
}): DemoMediaAsset {
  const slug = (input.slug ?? '').toLowerCase();
  for (const [prefix, asset] of EVENT_MEDIA_BY_SLUG_PREFIX) {
    if (slug === prefix || slug.startsWith(`${prefix}-`)) {
      return asset;
    }
  }

  const title = (input.title ?? '').toLowerCase();
  if (title.includes('mars') || title.includes('orbital') || title.includes('rendezvous')) {
    return DEMO_MEDIA_ASSETS.orbitalRendezvous;
  }
  if (title.includes('kelp') || title.includes('reef') || title.includes('marine')) {
    return DEMO_MEDIA_ASSETS.oceanReef;
  }
  if (title.includes('microgrid') || title.includes('grid') || title.includes('urban')) {
    return DEMO_MEDIA_ASSETS.urbanSkyline;
  }
  return DEMO_MEDIA_ASSETS.spaceObservatory;
}

export function getShowcaseSectionMedia(
  section: 'showcase_hero' | 'sandbox_hero' | 'annual_record' | 'events_section',
): DemoMediaAsset {
  switch (section) {
    case 'showcase_hero':
      return DEMO_MEDIA_ASSETS.archivalJournal;
    case 'sandbox_hero':
      return DEMO_MEDIA_ASSETS.coastalHorizon;
    case 'annual_record':
      return DEMO_MEDIA_ASSETS.archivalJournal;
    case 'events_section':
      return DEMO_MEDIA_ASSETS.orbitalRendezvous;
  }
}
