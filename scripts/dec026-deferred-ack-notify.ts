/** Evaluation-only notifications AFTER the original store's durable mutation returns. */
import { serializeOfflineDiscoveryAckV1 } from '../packages/core/src/index.js';
import { MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';
import { evaluationDeferredAck, type EvaluationDeferredAckController } from './dec026-deferred-ack.js';
export function installDeferredAckStoreNotifications(controller: EvaluationDeferredAckController = evaluationDeferredAck) {
  const ack = MailboxGenerationStore.prototype.acknowledge;
  const sync = MailboxGenerationStore.prototype.applySyncEvent;
  const withdraw = MailboxGenerationStore.prototype.withdraw;
  const front = (store: MailboxGenerationStore) => (store as any).options.relayIdentity.did as string;
  MailboxGenerationStore.prototype.acknowledge = function(...args) {
    const result = ack.apply(this, args);
    if (result.status === 'acknowledged' || result.status === 'duplicate') controller.notify(front(this), args[0]);
    return result;
  };
  MailboxGenerationStore.prototype.applySyncEvent = function(...args) {
    const result = sync.apply(this, args), event = args[0];
    if (result.status === 'acknowledged' || result.status === 'duplicate') {
      if (event.kind === 'ack') controller.notify(front(this), serializeOfflineDiscoveryAckV1(event.ack));
      else if (event.kind === 'withdrawal') controller.recheck(front(this));
    }
    return result;
  };
  MailboxGenerationStore.prototype.withdraw = function(...args) {
    const result = withdraw.apply(this, args); controller.recheck(front(this)); return result;
  };
  let restored = false;
  return () => { if (restored) return; restored = true;
    MailboxGenerationStore.prototype.acknowledge = ack;
    MailboxGenerationStore.prototype.applySyncEvent = sync;
    MailboxGenerationStore.prototype.withdraw = withdraw;
  };
}
