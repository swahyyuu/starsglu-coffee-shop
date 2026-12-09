import { useCallback, useEffect, useSyncExternalStore } from 'react';

export const CART_STORAGE_KEY = 'starsglu_guest_cart_v1';
export const CART_TTL_MS = 2 * 60 * 60 * 1000; // 7,200,000ms (2-hour sliding TTL)
export const MAX_ITEM_QUANTITY = 20;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface SelectedCartOption {
  groupName: string;
  optionId: string;
  optionName: string;
  priceDeltaIdr: number;
}

export interface GuestCartItem {
  cartItemId: string;
  productId: string;
  productName: string;
  categoryName: string;
  imageUrl: string | null;
  basePriceIdr: number;
  selectedOptions: SelectedCartOption[];
  unitTotalIdr: number;
  quantity: number;
  optionalRequest: string | null;
}

export interface AddCartItemInput {
  productId: string;
  productName: string;
  categoryName: string;
  imageUrl: string | null;
  basePriceIdr: number;
  selectedOptions: SelectedCartOption[];
  quantity: number;
  optionalRequest?: string | null;
}

export interface GuestCartState {
  items: GuestCartItem[];
  tableCode: string | null;
  customerName: string;
  couponCode: string | null;
  expiresAt: number;
}

export function createEmptyGuestCart(nowMs: number = Date.now()): GuestCartState {
  return {
    items: [],
    tableCode: null,
    customerName: '',
    couponCode: null,
    expiresAt: nowMs + CART_TTL_MS,
  };
}

function normalizeOptionalRequest(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().slice(0, 140);
  return trimmed.length > 0 ? trimmed : null;
}

export function buildCartItemId(
  productId: string,
  selectedOptions: SelectedCartOption[],
  optionalRequest: string | null,
): string {
  const optionKey = selectedOptions
    .map((o) => o.optionId)
    .sort()
    .join(',');
  const requestKey = optionalRequest ?? '';
  return `${productId}::${optionKey}::${requestKey}`;
}

function sanitizeSelectedOption(raw: unknown): SelectedCartOption | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.groupName !== 'string' ||
    typeof obj.optionId !== 'string' ||
    typeof obj.optionName !== 'string' ||
    typeof obj.priceDeltaIdr !== 'number' ||
    !Number.isSafeInteger(obj.priceDeltaIdr) ||
    obj.priceDeltaIdr < 0
  ) {
    return null;
  }
  return {
    groupName: obj.groupName,
    optionId: obj.optionId,
    optionName: obj.optionName,
    priceDeltaIdr: obj.priceDeltaIdr,
  };
}

function sanitizeCartItem(raw: unknown): GuestCartItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.productId !== 'string' ||
    typeof obj.productName !== 'string' ||
    typeof obj.basePriceIdr !== 'number' ||
    !Number.isSafeInteger(obj.basePriceIdr) ||
    obj.basePriceIdr < 0 ||
    typeof obj.quantity !== 'number' ||
    !Number.isSafeInteger(obj.quantity) ||
    obj.quantity < 1
  ) {
    return null;
  }

  const rawOptions = Array.isArray(obj.selectedOptions) ? obj.selectedOptions : [];
  const selectedOptions: SelectedCartOption[] = [];
  for (const opt of rawOptions) {
    const cleanOpt = sanitizeSelectedOption(opt);
    if (cleanOpt) selectedOptions.push(cleanOpt);
  }

  const optionalRequest = normalizeOptionalRequest(
    typeof obj.optionalRequest === 'string' ? obj.optionalRequest : null,
  );
  const deltaSum = selectedOptions.reduce((sum, opt) => sum + opt.priceDeltaIdr, 0);
  const unitTotalIdr = obj.basePriceIdr + deltaSum;
  const cartItemId =
    typeof obj.cartItemId === 'string' && obj.cartItemId.length > 0
      ? obj.cartItemId
      : buildCartItemId(obj.productId, selectedOptions, optionalRequest);

  return {
    cartItemId,
    productId: obj.productId,
    productName: obj.productName,
    categoryName: typeof obj.categoryName === 'string' ? obj.categoryName : 'Menu',
    imageUrl: typeof obj.imageUrl === 'string' ? obj.imageUrl : null,
    basePriceIdr: obj.basePriceIdr,
    selectedOptions,
    unitTotalIdr,
    quantity: Math.min(MAX_ITEM_QUANTITY, obj.quantity),
    optionalRequest,
  };
}

export function saveGuestCart(
  storage: StorageLike | null | undefined,
  state: GuestCartState,
  nowMs: number = Date.now(),
): GuestCartState {
  const nextState: GuestCartState = {
    ...state,
    expiresAt: nowMs + CART_TTL_MS,
  };

  if (storage) {
    try {
      storage.setItem(CART_STORAGE_KEY, JSON.stringify(nextState));
    } catch {
      // Ignore storage quota / private mode write failures
    }
  }

  return nextState;
}

export function loadGuestCart(
  storage: StorageLike | null | undefined,
  nowMs: number = Date.now(),
): GuestCartState {
  if (!storage) {
    return createEmptyGuestCart(nowMs);
  }

  let raw: string | null = null;
  try {
    raw = storage.getItem(CART_STORAGE_KEY);
  } catch {
    return createEmptyGuestCart(nowMs);
  }

  if (!raw) {
    return createEmptyGuestCart(nowMs);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    const empty = createEmptyGuestCart(nowMs);
    saveGuestCart(storage, empty, nowMs);
    return empty;
  }

  if (!parsed || typeof parsed !== 'object') {
    const empty = createEmptyGuestCart(nowMs);
    saveGuestCart(storage, empty, nowMs);
    return empty;
  }

  const record = parsed as Record<string, unknown>;
  if (
    typeof record.expiresAt !== 'number' ||
    !Number.isFinite(record.expiresAt) ||
    nowMs > record.expiresAt
  ) {
    const empty = createEmptyGuestCart(nowMs);
    saveGuestCart(storage, empty, nowMs);
    return empty;
  }

  const rawItems = Array.isArray(record.items) ? record.items : [];
  const items: GuestCartItem[] = [];
  for (const entry of rawItems) {
    const cleanItem = sanitizeCartItem(entry);
    if (cleanItem) items.push(cleanItem);
  }

  const restored: GuestCartState = {
    items,
    tableCode:
      typeof record.tableCode === 'string' && record.tableCode.trim().length > 0
        ? record.tableCode.trim().toUpperCase()
        : null,
    customerName:
      typeof record.customerName === 'string' ? record.customerName.slice(0, 60) : '',
    couponCode:
      typeof record.couponCode === 'string' && record.couponCode.trim().length > 0
        ? record.couponCode.trim().toUpperCase()
        : null,
    expiresAt: nowMs + CART_TTL_MS,
  };

  return saveGuestCart(storage, restored, nowMs);
}

export function addItemToCart(
  state: GuestCartState,
  input: AddCartItemInput,
  nowMs: number = Date.now(),
): GuestCartState {
  const optionalRequest = normalizeOptionalRequest(input.optionalRequest);
  const deltaSum = input.selectedOptions.reduce((sum, opt) => sum + opt.priceDeltaIdr, 0);
  const unitTotalIdr = input.basePriceIdr + deltaSum;
  const cartItemId = buildCartItemId(input.productId, input.selectedOptions, optionalRequest);
  const safeQty = Math.max(1, Math.min(MAX_ITEM_QUANTITY, Math.trunc(input.quantity)));

  const existingIndex = state.items.findIndex((item) => item.cartItemId === cartItemId);
  let nextItems: GuestCartItem[];

  if (existingIndex >= 0) {
    nextItems = state.items.map((item, idx) =>
      idx === existingIndex
        ? {
            ...item,
            quantity: Math.min(MAX_ITEM_QUANTITY, item.quantity + safeQty),
          }
        : item,
    );
  } else {
    nextItems = [
      ...state.items,
      {
        cartItemId,
        productId: input.productId,
        productName: input.productName,
        categoryName: input.categoryName,
        imageUrl: input.imageUrl,
        basePriceIdr: input.basePriceIdr,
        selectedOptions: input.selectedOptions,
        unitTotalIdr,
        quantity: safeQty,
        optionalRequest,
      },
    ];
  }

  return {
    ...state,
    items: nextItems,
    expiresAt: nowMs + CART_TTL_MS,
  };
}

export function updateCartItem(
  state: GuestCartState,
  targetCartItemId: string,
  input: AddCartItemInput,
  nowMs: number = Date.now(),
): GuestCartState {
  const targetIndex = state.items.findIndex((item) => item.cartItemId === targetCartItemId);
  if (targetIndex === -1) {
    return addItemToCart(state, input, nowMs);
  }

  const optionalRequest = normalizeOptionalRequest(input.optionalRequest);
  const deltaSum = input.selectedOptions.reduce((sum, opt) => sum + opt.priceDeltaIdr, 0);
  const unitTotalIdr = input.basePriceIdr + deltaSum;
  const nextCartItemId = buildCartItemId(input.productId, input.selectedOptions, optionalRequest);
  const safeQty = Math.max(1, Math.min(MAX_ITEM_QUANTITY, Math.trunc(input.quantity)));

  const duplicateIndex = state.items.findIndex(
    (item, idx) => idx !== targetIndex && item.cartItemId === nextCartItemId,
  );

  let nextItems: GuestCartItem[];
  if (duplicateIndex >= 0) {
    // Merge into the matching configuration line and remove the edited original entry to prevent duplicates
    nextItems = state.items
      .map((item, idx) =>
        idx === duplicateIndex
          ? {
              ...item,
              quantity: Math.min(MAX_ITEM_QUANTITY, item.quantity + safeQty),
            }
          : item,
      )
      .filter((_, idx) => idx !== targetIndex);
  } else {
    nextItems = state.items.map((item, idx) =>
      idx === targetIndex
        ? {
            cartItemId: nextCartItemId,
            productId: input.productId,
            productName: input.productName,
            categoryName: input.categoryName,
            imageUrl: input.imageUrl,
            basePriceIdr: input.basePriceIdr,
            selectedOptions: input.selectedOptions,
            unitTotalIdr,
            quantity: safeQty,
            optionalRequest,
          }
        : item,
    );
  }

  return {
    ...state,
    items: nextItems,
    expiresAt: nowMs + CART_TTL_MS,
  };
}

export function updateCartItemQuantity(
  state: GuestCartState,
  cartItemId: string,
  quantity: number,
  nowMs: number = Date.now(),
): GuestCartState {
  const safeQty = Math.trunc(quantity);
  const nextItems =
    safeQty <= 0
      ? state.items.filter((item) => item.cartItemId !== cartItemId)
      : state.items.map((item) =>
          item.cartItemId === cartItemId
            ? { ...item, quantity: Math.min(MAX_ITEM_QUANTITY, safeQty) }
            : item,
        );

  return {
    ...state,
    items: nextItems,
    expiresAt: nowMs + CART_TTL_MS,
  };
}

export function removeCartItem(
  state: GuestCartState,
  cartItemId: string,
  nowMs: number = Date.now(),
): GuestCartState {
  return {
    ...state,
    items: state.items.filter((item) => item.cartItemId !== cartItemId),
    expiresAt: nowMs + CART_TTL_MS,
  };
}

export function removeUnavailableFromCart(
  state: GuestCartState,
  productIds: string[],
  nowMs: number = Date.now(),
): GuestCartState {
  const blocked = new Set(productIds);
  return {
    ...state,
    items: state.items.filter((item) => !blocked.has(item.productId)),
    expiresAt: nowMs + CART_TTL_MS,
  };
}

export function cleanupLegacyLocalStorageCart(
  legacyStorage?: StorageLike | null,
): void {
  if (legacyStorage) {
    try {
      legacyStorage.removeItem?.(CART_STORAGE_KEY);
    } catch {
      // Ignore storage access restrictions
    }
    return;
  }
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(CART_STORAGE_KEY);
  } catch {
    // Ignore storage access restrictions
  }
}

function getBrowserStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

const listeners = new Set<() => void>();
let storeSnapshot: GuestCartState | null = null;
let legacyCleanedUp = false;

function ensureSnapshot(): GuestCartState {
  if (!legacyCleanedUp) {
    legacyCleanedUp = true;
    cleanupLegacyLocalStorageCart();
  }
  if (!storeSnapshot) {
    storeSnapshot = loadGuestCart(getBrowserStorage());
  }
  return storeSnapshot;
}

function commitSnapshot(nextState: GuestCartState): void {
  const persisted = saveGuestCart(getBrowserStorage(), nextState);
  storeSnapshot = persisted;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): GuestCartState {
  return ensureSnapshot();
}

export interface UseGuestCartResult {
  cart: GuestCartState;
  items: GuestCartItem[];
  tableCode: string | null;
  customerName: string;
  couponCode: string | null;
  expiresAt: number;
  subtotalIdr: number;
  itemCount: number;
  addItem: (input: AddCartItemInput) => void;
  updateItem: (targetCartItemId: string, input: AddCartItemInput) => void;
  updateQuantity: (cartItemId: string, quantity: number) => void;
  removeItem: (cartItemId: string) => void;
  removeUnavailableProducts: (productIds: string[]) => void;
  setTableCode: (tableCode: string | null) => void;
  setCustomerName: (customerName: string) => void;
  setCouponCode: (couponCode: string | null) => void;
  clearCart: () => void;
}

export function useGuestCart(): UseGuestCartResult {
  const cart = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    cleanupLegacyLocalStorageCart();
    const handleStorage = (event: StorageEvent) => {
      if (
        event.storageArea === window.sessionStorage &&
        (event.key === CART_STORAGE_KEY || event.key === null)
      ) {
        storeSnapshot = loadGuestCart(getBrowserStorage());
        for (const listener of listeners) {
          listener();
        }
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const addItem = useCallback((input: AddCartItemInput) => {
    commitSnapshot(addItemToCart(ensureSnapshot(), input));
  }, []);

  const updateItem = useCallback((targetCartItemId: string, input: AddCartItemInput) => {
    commitSnapshot(updateCartItem(ensureSnapshot(), targetCartItemId, input));
  }, []);

  const updateQuantity = useCallback((cartItemId: string, quantity: number) => {
    commitSnapshot(updateCartItemQuantity(ensureSnapshot(), cartItemId, quantity));
  }, []);

  const removeItem = useCallback((cartItemId: string) => {
    commitSnapshot(removeCartItem(ensureSnapshot(), cartItemId));
  }, []);

  const removeUnavailableProducts = useCallback((productIds: string[]) => {
    commitSnapshot(removeUnavailableFromCart(ensureSnapshot(), productIds));
  }, []);

  const setTableCode = useCallback((tableCode: string | null) => {
    const current = ensureSnapshot();
    const normalized = tableCode && tableCode.trim().length > 0 ? tableCode.trim().toUpperCase() : null;
    commitSnapshot({ ...current, tableCode: normalized });
  }, []);

  const setCustomerName = useCallback((customerName: string) => {
    const current = ensureSnapshot();
    commitSnapshot({ ...current, customerName: customerName.slice(0, 60) });
  }, []);

  const setCouponCode = useCallback((couponCode: string | null) => {
    const current = ensureSnapshot();
    const normalized =
      couponCode && couponCode.trim().length > 0 ? couponCode.trim().toUpperCase() : null;
    commitSnapshot({ ...current, couponCode: normalized });
  }, []);

  const clearCart = useCallback(() => {
    commitSnapshot(createEmptyGuestCart());
  }, []);

  const subtotalIdr = cart.items.reduce(
    (sum, item) => sum + item.unitTotalIdr * item.quantity,
    0,
  );
  const itemCount = cart.items.reduce((sum, item) => sum + item.quantity, 0);

  return {
    cart,
    items: cart.items,
    tableCode: cart.tableCode,
    customerName: cart.customerName,
    couponCode: cart.couponCode,
    expiresAt: cart.expiresAt,
    subtotalIdr,
    itemCount,
    addItem,
    updateItem,
    updateQuantity,
    removeItem,
    removeUnavailableProducts,
    setTableCode,
    setCustomerName,
    setCouponCode,
    clearCart,
  };
}
