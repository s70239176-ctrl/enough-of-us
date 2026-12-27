/**
 * Two official ZIP-316 test-vector addresses (see __fixtures__/zip316-unified-address-vectors.json for source and
 * licence). Their keys come from a published test seed, so they belong to nobody. They are used only where nothing
 * is ever paid: practice mode and dry price estimates. Live pages never offer them.
 */
export const SAMPLE_SHIELDED_ADDRESSES = {
  /** Orchard + Sapling receivers (test vector 2). */
  contribution:
    'u1ay3aawlldjrmxqnjf5medr5ma6p3acnet464ht8lmwplq5cd3ugytcmlf96rrmtgwldc75x94qn4n8pgen36y8tywlq6yjk7lkf3fa8wzjrav8z2xpxqnrnmjxh8tmz6jhfh425t7f3vy6p4pd3zmqayq49efl2c4xydc0gszg660q9p',
  /** Orchard receiver only (test vector 6): a different address, as a refund needs. */
  refund: 'u1ddnjsdcpm36r6aq79n3s68shjweksnmwtdltrh046s8m6xcws9ygyawalxx8n6hg6vegk0wh8zjnafxgh6msppjsljvyt0ynece3lvm0',
} as const;
