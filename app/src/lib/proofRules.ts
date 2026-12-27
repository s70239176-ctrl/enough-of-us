/** What the proof page says the contracts are tested for. proofRules.test.ts fails if a named test doesn't exist. */
export const RULES: readonly { rule: string; tests: readonly string[] }[] = [
  {
    rule: 'A fund can’t exist unless its payee signed its exact terms',
    tests: ['test_createPot_rejectsSignatureFromSomeoneElse', 'test_createPot_rejectsAnyChangedTerm'],
  },
  {
    rule: 'Only the signed payee can be paid, and only once the goal is met',
    tests: ['test_release_paysThePayeeOnly_andAnyoneCanTriggerIt', 'invariant_payeeGetsAllOrNothing'],
  },
  {
    rule: 'If the goal is missed, everyone can take their money back',
    tests: ['test_refund_everyoneGetsTheirMoneyBackWhenTheGoalIsMissed'],
  },
  { rule: 'Whoever delivers a refund can’t redirect it', tests: ['test_refund_relayerCannotRedirectTheMoney'] },
  {
    rule: 'A refund signature works once, on one fund',
    tests: ['test_refund_signatureCannotBeReplayed_evenAfterMoneyReturns', 'test_refund_signatureForOnePotIsUselessOnAnother'],
  },
  { rule: 'Nobody can block a refund by sending dust', tests: ['test_refund_dustCannotBlockASignedRefund'] },
  { rule: 'A fund always holds everything it owes', tests: ['invariant_solvent'] },
  { rule: 'The public ledger never holds a name', tests: ['test_ledger_recordsEveryMovementWithoutNames'] },
];

export const CHECKS: readonly { what: string; how: string }[] = [
  { what: 'Unit and fuzz tests', how: 'Every rule, tried with ordinary and random values: who can be paid, when refunds open, how much each slip can take back.' },
  { what: 'Invariant tests', how: 'Thousands of random contributions, deadlines, releases and refunds in random order. Money must never be created or lost.' },
  { what: 'The real USDT contract', how: 'Both endings run against it on a copy of BNB Chain mainnet.' },
  { what: 'End to end', how: 'This site’s own code and relayer take funds to both endings on that copy, while an attacker tries to get in the way.' },
  { what: 'Signatures', how: 'What this site asks people to sign is compared with values fixed in the contracts’ own tests.' },
];
