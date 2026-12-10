/** Leave reply headroom within the private transport's unchanged 10s budget. */
export function clientHeldContentPollMs(privateRoute: boolean): number {
  return privateRoute ? 8_000 : 10_000;
}
