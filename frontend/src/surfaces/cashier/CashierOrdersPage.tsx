import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_SERVICE_CHARGE_IDR,
  type CategoryDto,
  type CouponDto,
  type InvoiceDto,
  type MenuResponse,
  type OrderDto,
  type OrderItemInput,
  type PaymentMethod,
  type ProductDto,
  type SseOrderEvent,
  type TableDto,
  type VerifyPaymentResponse,
} from '@starsglu/contracts';
import { apiFetch, ApiClientError } from '../../shared/apiClient';
import { ErrorBanner } from '../../shared/components';
import { CashierShell, type CashierActivePane } from '../../shared/shells';
import { useAuth } from '../auth/useAuth';
import { OrderQueuePane, type QueueTabStatus } from './OrderQueuePane';
import { PosCatalogPane, type PosCatalogAddItemPayload } from './PosCatalogPane';
import { ReceiptPaymentPanel, type WalkInDraftState } from './ReceiptPaymentPanel';
import { ThermalReceiptPrintView } from './ThermalReceiptPrintView';
import { WalkInQrModal } from './WalkInQrModal';
import { useOrderStream } from './useOrderStream';

function playNewOrderChime() {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(659.25, now); // E5
    gain1.gain.setValueAtTime(0.08, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.16);

    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(830.61, now + 0.12); // G#5
    gain2.gain.setValueAtTime(0.08, now + 0.12);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.12);
    osc2.stop(now + 0.34);

    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 500);
  } catch {
    // Ignore audio restriction in headless/muted environments
  }
}

export function CashierOrdersPage() {
  const { user, logout } = useAuth();

  const [orders, setOrders] = useState<OrderDto[]>([]);
  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [products, setProducts] = useState<ProductDto[]>([]);
  const [tables, setTables] = useState<TableDto[]>([]);
  const [activeCoupons, setActiveCoupons] = useState<CouponDto[]>([]);
  const [serviceChargeIdr, setServiceChargeIdr] = useState<number>(DEFAULT_SERVICE_CHARGE_IDR);

  const [loadingOrders, setLoadingOrders] = useState(true);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [busyProductId, setBusyProductId] = useState<string | null>(null);

  const [activePane, setActivePane] = useState<CashierActivePane>('queue');
  const [activeQueueTab, setActiveQueueTab] = useState<QueueTabStatus>('WAITING_PAYMENT');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [walkInDraft, setWalkInDraft] = useState<WalkInDraftState | null>(null);
  const [chimeEnabled, setChimeEnabled] = useState(true);

  const [receiptInvoice, setReceiptInvoice] = useState<InvoiceDto | null>(null);
  const [receiptModalOpen, setReceiptModalOpen] = useState(false);
  const [walkInQrOrder, setWalkInQrOrder] = useState<OrderDto | null>(null);

  const fetchOrders = useCallback(async () => {
    try {
      const data = await apiFetch<OrderDto[]>('/api/v1/cashier/orders');
      setOrders((prevOrders) => {
        const detachedById = new Map<string, { reason: string; updatedAt: string }>();
        for (const prevOrder of prevOrders) {
          if (prevOrder.coupon_detached_reason) {
            detachedById.set(prevOrder.id, {
              reason: prevOrder.coupon_detached_reason,
              updatedAt: prevOrder.updated_at,
            });
          }
        }
        return data.map((order) => {
          const detached = detachedById.get(order.id);
          if (
            detached &&
            detached.updatedAt === order.updated_at &&
            order.order_status === 'WAITING_PAYMENT' &&
            !order.coupon_code_snapshot
          ) {
            return { ...order, coupon_detached_reason: detached.reason };
          }
          return order;
        });
      });
      setLoadError(null);
      // Keep the current selection only while it still exists; never auto-select (right pane stays clean).
      setSelectedOrderId((prev) => (prev && data.some((o) => o.id === prev) ? prev : null));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load cashier order queue.');
    } finally {
      setLoadingOrders(false);
    }
  }, []);

  const fetchCatalogAndCoupons = useCallback(async () => {
    try {
      const [menuRes, couponsRes] = await Promise.all([
        apiFetch<MenuResponse>('/api/v1/menu'),
        apiFetch<CouponDto[]>('/api/v1/coupons/active'),
      ]);
      setCategories(menuRes.categories);
      setProducts(menuRes.products);
      setTables(menuRes.tables);
      setActiveCoupons(couponsRes);
      setServiceChargeIdr(menuRes.service_charge_idr ?? DEFAULT_SERVICE_CHARGE_IDR);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load POS catalog.');
    } finally {
      setLoadingCatalog(false);
    }
  }, []);

  useEffect(() => {
    void fetchOrders();
    void fetchCatalogAndCoupons();
  }, [fetchOrders, fetchCatalogAndCoupons]);

  const handleSseEvent = useCallback(
    (event: SseOrderEvent) => {
      if (event.type === 'ORDER_CREATED' && chimeEnabled) {
        playNewOrderChime();
      }
      if (event.type === 'PRODUCT_AVAILABILITY_CHANGED') {
        void fetchCatalogAndCoupons();
        return;
      }
      void fetchOrders();
    },
    [chimeEnabled, fetchOrders, fetchCatalogAndCoupons],
  );

  const handleSseResync = useCallback(() => {
    void fetchOrders();
    void fetchCatalogAndCoupons();
  }, [fetchOrders, fetchCatalogAndCoupons]);

  const { status: sseStatus } = useOrderStream(handleSseEvent, handleSseResync);

  const selectedOrder = useMemo(
    () => orders.find((o) => o.id === selectedOrderId) ?? null,
    [orders, selectedOrderId],
  );

  const productQtyMap = useMemo(() => {
    const map = new Map<string, number>();
    if (walkInDraft) {
      for (const item of walkInDraft.items) {
        map.set(item.productId, (map.get(item.productId) ?? 0) + item.quantity);
      }
      return map;
    }
    if (selectedOrder && selectedOrder.order_status === 'WAITING_PAYMENT') {
      for (const item of selectedOrder.items) {
        map.set(item.product_id, (map.get(item.product_id) ?? 0) + item.quantity);
      }
    }
    return map;
  }, [walkInDraft, selectedOrder]);

  const handleStartWalkIn = () => {
    setPanelError(null);
    setWalkInDraft({
      customerName: 'Walk-In Guest',
      tableCode: 'TAKE_AWAY',
      couponCode: null,
      paymentMethod: 'CASH',
      items: [],
    });
    setActivePane('catalog');
  };

  // Item #4: any view/tab switch clears the right-side slip/payment panel (selection, draft, banners).
  const resetRightPanel = () => {
    setSelectedOrderId(null);
    setWalkInDraft(null);
    setPanelError(null);
    setReceiptModalOpen(false);
    setWalkInQrOrder(null);
  };

  const handleSwitchPane = (pane: CashierActivePane) => {
    if (pane !== activePane) resetRightPanel();
    setActivePane(pane);
  };

  const handleSelectQueueTab = (tab: QueueTabStatus) => {
    if (tab !== activeQueueTab) resetRightPanel();
    setActiveQueueTab(tab);
  };

  const handleSelectOrder = (orderId: string) => {
    setWalkInDraft(null);
    setPanelError(null);
    setSelectedOrderId(orderId);
  };

  const handleEditOrderItemsInCatalog = (orderId: string) => {
    setWalkInDraft(null);
    setPanelError(null);
    setSelectedOrderId(orderId);
    setActivePane('catalog');
  };

  const handleEditOrderItems = async (
    orderId: string,
    payload: {
      table_code?: string;
      customer_name?: string;
      coupon_code?: string | null;
      items: OrderItemInput[];
    },
  ) => {
    setSubmitting(true);
    setPanelError(null);
    try {
      const updated = await apiFetch<OrderDto>(`/api/v1/cashier/orders/${orderId}/items`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
      void fetchCatalogAndCoupons();
    } catch (err) {
      setPanelError(
        err instanceof ApiClientError || err instanceof Error
          ? err.message
          : 'Failed to update unpaid order items.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddProductToActiveOrder = async (payload: PosCatalogAddItemPayload) => {
    if (walkInDraft) {
      const optionKey = payload.selectedOptions
        .map((o) => o.option_id)
        .sort()
        .join('|');
      const noteKey = payload.optionalRequest ?? '';

      setWalkInDraft((prev) => {
        if (!prev) return prev;
        const existingIndex = prev.items.findIndex((item) => {
          const itemKey = item.selectedOptions
            .map((o) => o.option_id)
            .sort()
            .join('|');
          return (
            item.productId === payload.product.id &&
            itemKey === optionKey &&
            (item.optionalRequest ?? '') === noteKey
          );
        });

        if (existingIndex >= 0) {
          return {
            ...prev,
            items: prev.items.map((item, idx) =>
              idx === existingIndex
                ? { ...item, quantity: Math.min(20, item.quantity + payload.quantity) }
                : item,
            ),
          };
        }

        return {
          ...prev,
          items: [
            ...prev.items,
            {
              localId: crypto.randomUUID(),
              productId: payload.product.id,
              productName: payload.product.name,
              categoryName: payload.product.category_name ?? 'Menu',
              imageUrl: payload.product.image_url,
              unitBasePriceIdr: payload.product.price_idr,
              selectedOptions: payload.selectedOptions,
              quantity: payload.quantity,
              optionalRequest: payload.optionalRequest,
            },
          ],
        };
      });
      return;
    }

    if (selectedOrder && selectedOrder.order_status === 'WAITING_PAYMENT') {
      const optionKey = payload.selectedOptions
        .map((o) => o.option_id)
        .sort()
        .join('|');
      const noteKey = payload.optionalRequest ?? '';

      const existingItems: OrderItemInput[] = selectedOrder.items.map((item) => ({
        product_id: item.product_id,
        option_ids: item.options_snapshot_json.map((o) => o.option_id),
        quantity: item.quantity,
        optional_request: item.optional_request,
      }));

      const matchIdx = existingItems.findIndex((item) => {
        const key = [...item.option_ids].sort().join('|');
        return (
          item.product_id === payload.product.id &&
          key === optionKey &&
          (item.optional_request ?? '') === noteKey
        );
      });

      if (matchIdx >= 0) {
        const target = existingItems[matchIdx];
        if (target) {
          existingItems[matchIdx] = {
            ...target,
            quantity: Math.min(20, target.quantity + payload.quantity),
          };
        }
      } else {
        existingItems.push({
          product_id: payload.product.id,
          option_ids: payload.selectedOptions.map((o) => o.option_id),
          quantity: payload.quantity,
          optional_request: payload.optionalRequest,
        });
      }

      await handleEditOrderItems(selectedOrder.id, {
        coupon_code: selectedOrder.coupon_code_snapshot,
        items: existingItems,
      });
      return;
    }

    // No unpaid order selected: initialize a walk-in draft with this first item
    setPanelError(null);
    setWalkInDraft({
      customerName: 'Walk-In Guest',
      tableCode: 'TAKE_AWAY',
      couponCode: null,
      paymentMethod: 'CASH',
      items: [
        {
          localId: crypto.randomUUID(),
          productId: payload.product.id,
          productName: payload.product.name,
          categoryName: payload.product.category_name ?? 'Menu',
          imageUrl: payload.product.image_url,
          unitBasePriceIdr: payload.product.price_idr,
          selectedOptions: payload.selectedOptions,
          quantity: payload.quantity,
          optionalRequest: payload.optionalRequest,
        },
      ],
    });
  };

  const handleSubmitWalkIn = async () => {
    if (!walkInDraft || walkInDraft.items.length === 0) return;
    setSubmitting(true);
    setPanelError(null);
    try {
      const created = await apiFetch<OrderDto>('/api/v1/cashier/orders/walk-in', {
        method: 'POST',
        body: JSON.stringify({
          table_code: walkInDraft.tableCode,
          customer_name: walkInDraft.customerName.trim() || 'Walk-In Guest',
          payment_method: walkInDraft.paymentMethod,
          coupon_code: walkInDraft.couponCode,
          items: walkInDraft.items.map((item) => ({
            product_id: item.productId,
            option_ids: item.selectedOptions.map((o) => o.option_id),
            quantity: item.quantity,
            optional_request: item.optionalRequest,
          })),
        }),
      });
      setWalkInDraft(null);
      setOrders((prev) => [created, ...prev.filter((o) => o.id !== created.id)]);
      setSelectedOrderId(created.id);
      setActiveQueueTab('WAITING_PAYMENT');
      setActivePane('queue');
      setWalkInQrOrder(created);
      void fetchCatalogAndCoupons();
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Unable to create walk-in order.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyPayment = async (
    orderId: string,
    payload: {
      availability_confirmed: true;
      confirmed_payment_method: PaymentMethod;
      apply_cash_rounding: boolean;
      cash_received_idr: number | null;
      payment_reference: string | null;
    },
  ) => {
    setSubmitting(true);
    setPanelError(null);
    try {
      const res = await apiFetch<VerifyPaymentResponse>(
        `/api/v1/cashier/orders/${orderId}/verify-payment`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
      );
      setOrders((prev) => prev.map((o) => (o.id === res.order.id ? res.order : o)));
      setActiveQueueTab('PAID');
      setReceiptInvoice(res.invoice);
      setReceiptModalOpen(true);
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Failed to verify payment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTransitionStatus = async (
    orderId: string,
    nextStatus: 'IN_PROGRESS' | 'READY' | 'COMPLETED' | 'CANCELLED',
    cancelReason?: string,
  ) => {
    setSubmitting(true);
    setPanelError(null);
    try {
      const updated = await apiFetch<OrderDto>(`/api/v1/cashier/orders/${orderId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          order_status: nextStatus,
          ...(cancelReason ? { cancel_reason: cancelReason } : {}),
        }),
      });
      setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
      if (nextStatus === 'CANCELLED') {
        setSelectedOrderId((prev) => (prev === updated.id ? null : prev));
        void fetchCatalogAndCoupons();
      } else {
        setActiveQueueTab(nextStatus);
      }
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Unable to update order status.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleProductAvailability = async (product: ProductDto) => {
    setBusyProductId(product.id);
    try {
      const updated = await apiFetch<ProductDto>(
        `/api/v1/cashier/products/${product.id}/availability`,
        {
          method: 'PATCH',
          body: JSON.stringify({ is_available: !product.is_available }),
        },
      );
      setProducts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to toggle stock status.');
    } finally {
      setBusyProductId(null);
    }
  };

  const handleOpenReceipt = (order: OrderDto) => {
    if (order.invoice) {
      setReceiptInvoice(order.invoice);
      setReceiptModalOpen(true);
    }
  };

  const totalNonCancelledOrders = orders.filter((o) => o.order_status !== 'CANCELLED').length;

  return (
    <>
      <CashierShell
        sseStatus={sseStatus}
        chimeEnabled={chimeEnabled}
        onToggleChime={() => setChimeEnabled((prev) => !prev)}
        totalOrders={totalNonCancelledOrders}
        activePane={activePane}
        onSwitchPane={handleSwitchPane}
        onRefreshQueue={() => void fetchOrders()}
        staffName={user?.full_name ?? user?.username ?? 'Cashier'}
        staffRole={user?.role ?? 'CASHIER'}
        onLogout={() => void logout()}
        leftPane={
          <div className="space-y-4">
            <h1 className="sr-only">StarsGlu Cashier POS Workspace</h1>
            {loadError ? (
              <ErrorBanner
                tone="danger"
                title="POS Sync Notice"
                message={loadError}
                onRetry={() => {
                  void fetchOrders();
                  void fetchCatalogAndCoupons();
                }}
              />
            ) : null}

            {activePane === 'queue' ? (
              <OrderQueuePane
                orders={orders}
                loading={loadingOrders}
                activeTab={activeQueueTab}
                onSelectTab={handleSelectQueueTab}
                selectedOrderId={walkInDraft ? null : selectedOrderId}
                onSelectOrder={handleSelectOrder}
                onStartWalkIn={handleStartWalkIn}
                onEditOrderItems={handleEditOrderItemsInCatalog}
              />
            ) : (
              <PosCatalogPane
                categories={categories}
                products={products}
                loading={loadingCatalog}
                editingOrder={
                  !walkInDraft && selectedOrder?.order_status === 'WAITING_PAYMENT'
                    ? selectedOrder
                    : null
                }
                isWalkInDraft={Boolean(walkInDraft)}
                productQtyMap={productQtyMap}
                busyProductId={busyProductId}
                onAddProductToActiveOrder={handleAddProductToActiveOrder}
                onToggleAvailability={handleToggleProductAvailability}
                onBackToQueue={() => setActivePane('queue')}
                onDiscardWalkIn={() => {
                  setWalkInDraft(null);
                  setActivePane('queue');
                }}
              />
            )}
          </div>
        }
        rightPane={
          <ReceiptPaymentPanel
            order={walkInDraft ? null : selectedOrder}
            walkInDraft={walkInDraft}
            tables={tables}
            products={products}
            activeCoupons={activeCoupons}
            serviceChargeIdr={serviceChargeIdr}
            submitting={submitting}
            panelError={panelError}
            onDismissError={() => setPanelError(null)}
            onUpdateWalkInDraft={(updater) =>
              setWalkInDraft((prev) => (prev ? updater(prev) : prev))
            }
            onDiscardWalkIn={() => {
              setWalkInDraft(null);
              setActivePane('queue');
            }}
            onSubmitWalkIn={handleSubmitWalkIn}
            onSwitchToCatalog={() => setActivePane('catalog')}
            onEditOrderItems={handleEditOrderItems}
            onVerifyPayment={handleVerifyPayment}
            onTransitionStatus={handleTransitionStatus}
            onOpenReceipt={handleOpenReceipt}
            onOpenCustomerQr={(o) => setWalkInQrOrder(o)}
          />
        }
      />

      <ThermalReceiptPrintView
        open={receiptModalOpen}
        invoice={receiptInvoice}
        onClose={() => setReceiptModalOpen(false)}
      />

      <WalkInQrModal
        open={Boolean(walkInQrOrder)}
        order={walkInQrOrder}
        onClose={() => setWalkInQrOrder(null)}
      />
    </>
  );
}
