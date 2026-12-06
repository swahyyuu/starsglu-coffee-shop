import { AlertTriangle } from 'lucide-react';
import type { UnavailableItem } from '@starsglu/contracts';
import { Button, Modal } from '../../shared/components';

export interface OutOfStockPromptModalProps {
  open: boolean;
  unavailableItems: UnavailableItem[];
  onRemoveAndContinue: () => void;
  onReturnToMenu: () => void;
}

export function OutOfStockPromptModal({
  open,
  unavailableItems,
  onRemoveAndContinue,
  onReturnToMenu,
}: OutOfStockPromptModalProps) {
  return (
    <Modal
      open={open}
      onClose={onReturnToMenu}
      title="Some Items Just Sold Out"
      description="The items below became unavailable while you were browsing. Your other cart items are safe."
      footer={
        <>
          <Button variant="secondary" onClick={onReturnToMenu}>
            Return to Menu
          </Button>
          <Button variant="primary" onClick={onRemoveAndContinue}>
            Remove Sold-Out Item(s) &amp; Continue
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center gap-3 rounded-md bg-status-danger-bg border border-status-danger-border px-3.5 py-3 text-status-danger-text">
          <AlertTriangle className="w-5 h-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <p className="text-sm font-medium">
            Stock changed at the counter before checkout verification.
          </p>
        </div>

        <ul className="space-y-2" aria-label="Sold out cart items">
          {unavailableItems.map((item) => (
            <li
              key={item.product_id}
              className="flex items-center justify-between gap-3 rounded-md border border-border-subtle bg-surface px-3.5 py-2.5 text-sm"
            >
              <span className="font-semibold text-text-primary">{item.product_name}</span>
              <span className="text-xs font-semibold text-status-danger-text">{item.reason}</span>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}
