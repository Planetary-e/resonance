/** Diagnostic receive-window choice. The private transport still owns its full 10s budget. */
export function clientHeldContentPollMs(privateRoute: boolean, experimentalHeadroom: boolean): number {
  return privateRoute && experimentalHeadroom ? 8_000 : 10_000;
}
