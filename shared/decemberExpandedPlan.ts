import {DECEMBER_2026_APPROVED_PLAN} from './directCampaign.js';

const additions: Record<string, number> = {
  'mtn-6gb':2629, 'mtn-8gb':3499, 'mtn-10gb':4369, 'mtn-15gb':6539,
  'mtn-20gb':8699, 'mtn-25gb':10849, 'mtn-30gb':12999, 'mtn-40gb':17299,
  'at-1gb':479, 'at-2gb':889, 'at-3gb':1329, 'at-4gb':1759, 'at-5gb':2189,
  'at-6gb':2619, 'at-7gb':3049, 'at-8gb':3479, 'at-9gb':3909, 'at-10gb':4339, 'at-12gb':5199,
  'at-15gb':6489, 'at-20gb':8649, 'at-25gb':10799, 'at-30gb':12949, 'at-40gb':17249,
  'at-50gb':21549, 'at-100gb':42999,
  'telecel-10gb':4349, 'telecel-15gb':6449, 'telecel-20gb':8549, 'telecel-25gb':10599,
  'telecel-30gb':12279, 'telecel-40gb':16369, 'telecel-50gb':20349, 'telecel-100gb':39599,
};

/** Founder-approved Admin form preset. Effective prices still come from saved campaign settings. */
export const DECEMBER_EXPANDED_PLAN = {
  ...DECEMBER_2026_APPROVED_PLAN,
  products: {
    ...DECEMBER_2026_APPROVED_PLAN.products,
    ...Object.fromEntries(Object.entries(additions).map(([id,campaignMinor])=>[id,{campaignMinor}])),
  },
};
