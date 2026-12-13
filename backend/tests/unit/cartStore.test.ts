import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addItemToCart,
  buildCartItemId,
  CART_STORAGE_KEY,
  CART_TTL_MS,
  cleanupLegacyLocalStorageCart,
  createEmptyGuestCart,
  loadGuestCart,
  removeUnavailableFromCart,
  saveGuestCart,
  updateCartItem,
  type GuestCartState,
  type StorageLike,
} from '../../../frontend/src/surfaces/customer/cartStore.ts';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
  };
}

const SAMPLE_CAPPUCCINO_ITEM = {
  cartItemId: 'item-cap-large',
  productId: 'prod-cappuccino',
  productName: 'Cappuccino Latte',
  categoryName: 'Coffee',
  imageUrl: '/images/cappuccino-latte.svg',
  basePriceIdr: 32_000,
  selectedOptions: [
    {
      groupName: 'Cup Size',
      optionId: 'opt-large',
      optionName: 'Large',
      priceDeltaIdr: 6_000,
    },
  ],
  unitTotalIdr: 38_000,
  quantity: 1,
  optionalRequest: 'Extra hot foam',
};

const SAMPLE_CROISSANT_ITEM = {
  cartItemId: 'item-croissant',
  productId: 'prod-croissant',
  productName: 'Butter Croissant',
  categoryName: 'Pastries',
  imageUrl: '/images/butter-croissant.svg',
  basePriceIdr: 24_000,
  selectedOptions: [],
  unitTotalIdr: 24_000,
  quantity: 2,
  optionalRequest: null,
};

test('loadGuestCart restores valid cart within 2 hours and extends sliding TTL', () => {
  const initialNow = 1_700_000_000_000;
  const saved: GuestCartState = {
    items: [SAMPLE_CAPPUCCINO_ITEM],
    tableCode: 'T04',
    customerName: 'Budi',
    couponCode: 'STARS20',
    expiresAt: initialNow + 1_000_000,
  };
  const storage = createMemoryStorage({
    [CART_STORAGE_KEY]: JSON.stringify(saved),
  });

  const reloadNow = initialNow + 500_000;
  const restored = loadGuestCart(storage, reloadNow);

  assert.equal(restored.items.length, 1);
  assert.equal(restored.items[0]?.productName, 'Cappuccino Latte');
  assert.equal(restored.items[0]?.optionalRequest, 'Extra hot foam');
  assert.equal(restored.tableCode, 'T04');
  assert.equal(restored.customerName, 'Budi');
  assert.equal(restored.couponCode, 'STARS20');
  assert.equal(restored.expiresAt, reloadNow + CART_TTL_MS);

  // Verify extended TTL was persisted back to storage
  const persistedRaw = storage.getItem(CART_STORAGE_KEY);
  assert.ok(persistedRaw);
  const persisted = JSON.parse(persistedRaw) as GuestCartState;
  assert.equal(persisted.expiresAt, reloadNow + CART_TTL_MS);
});

test('loadGuestCart resets cleanly when 2-hour TTL has expired (Review Focus #2)', () => {
  const savedNow = 1_700_000_000_000;
  const storage = createMemoryStorage();
  saveGuestCart(
    storage,
    {
      ...createEmptyGuestCart(savedNow),
      items: [SAMPLE_CAPPUCCINO_ITEM],
      tableCode: 'T04',
      customerName: 'Budi',
      couponCode: 'STARS20',
    },
    savedNow,
  );

  const afterTwoHours = savedNow + CART_TTL_MS + 1;
  const restored = loadGuestCart(storage, afterTwoHours);

  assert.deepEqual(restored.items, []);
  assert.equal(restored.tableCode, null);
  assert.equal(restored.customerName, '');
  assert.equal(restored.couponCode, null);
  assert.equal(restored.expiresAt, afterTwoHours + CART_TTL_MS);
});

test('loadGuestCart recovers cleanly from malformed JSON without throwing (Review Focus #2)', () => {
  const now = 1_700_000_000_000;
  const storage = createMemoryStorage({
    [CART_STORAGE_KEY]: '{bad-json',
  });

  const restored = loadGuestCart(storage, now);
  assert.deepEqual(restored.items, []);
  assert.equal(restored.tableCode, null);
  assert.equal(restored.customerName, '');
  assert.equal(restored.couponCode, null);
  assert.equal(restored.expiresAt, now + CART_TTL_MS);
});

test('removeUnavailableProducts removes only sold-out products and preserves valid items', () => {
  const now = 1_700_000_000_000;
  const state: GuestCartState = {
    items: [SAMPLE_CAPPUCCINO_ITEM, SAMPLE_CROISSANT_ITEM],
    tableCode: 'T04',
    customerName: 'Budi',
    couponCode: 'STARS20',
    expiresAt: now + CART_TTL_MS,
  };

  const next = removeUnavailableFromCart(state, ['prod-croissant'], now + 1000);
  assert.equal(next.items.length, 1);
  assert.equal(next.items[0]?.productId, 'prod-cappuccino');
  assert.equal(next.tableCode, 'T04');
  assert.equal(next.customerName, 'Budi');
  assert.equal(next.couponCode, 'STARS20');
  assert.equal(next.expiresAt, now + 1000 + CART_TTL_MS);
});

test('tab-isolated sessionStorage carts do not leak across tabs and legacy localStorage key is cleaned up (Item #5)', () => {
  const now = 1_700_000_000_000;
  const legacyLocalStorage = createMemoryStorage({
    [CART_STORAGE_KEY]: JSON.stringify({
      items: [SAMPLE_CAPPUCCINO_ITEM],
      tableCode: 'T04',
      customerName: 'Stale Guest',
      couponCode: null,
      expiresAt: now + CART_TTL_MS,
    }),
  });
  const tabASessionStorage = createMemoryStorage();
  const tabBSessionStorage = createMemoryStorage();

  // Cleanup removes stale localStorage cart without affecting tab sessionStorage
  cleanupLegacyLocalStorageCart(legacyLocalStorage);
  assert.equal(legacyLocalStorage.getItem(CART_STORAGE_KEY), null);

  // Tab A adds item; Tab B remains isolated and empty
  saveGuestCart(
    tabASessionStorage,
    {
      ...createEmptyGuestCart(now),
      items: [SAMPLE_CAPPUCCINO_ITEM],
      tableCode: 'T04',
    },
    now,
  );

  const tabARestored = loadGuestCart(tabASessionStorage, now + 5000);
  const tabBRestored = loadGuestCart(tabBSessionStorage, now + 5000);
  assert.equal(tabARestored.items.length, 1);
  assert.equal(tabBRestored.items.length, 0);
});

test('updateCartItem updates exact line options, note, and qty without creating duplicates (Batch 2.5J #10)', () => {
  const now = 1_700_000_000_000;
  let state = createEmptyGuestCart(now);

  // Add item 1: Hot + Large
  state = addItemToCart(
    state,
    {
      productId: 'prod-cappuccino',
      productName: 'Cappuccino Latte',
      categoryName: 'Coffee',
      imageUrl: '/images/cappuccino-latte.svg',
      basePriceIdr: 32_000,
      selectedOptions: [
        { groupName: 'Temperature', optionId: 'opt-hot', optionName: 'Hot', priceDeltaIdr: 0 },
        { groupName: 'Cup Size', optionId: 'opt-large', optionName: 'Large', priceDeltaIdr: 6_000 },
      ],
      quantity: 1,
      optionalRequest: 'Less ice',
    },
    now,
  );
  assert.equal(state.items.length, 1);
  const firstId = state.items[0]!.cartItemId;

  // Edit item 1 -> Iced + Regular + new note + qty 2 (must update in place, still 1 line)
  state = updateCartItem(
    state,
    firstId,
    {
      productId: 'prod-cappuccino',
      productName: 'Cappuccino Latte',
      categoryName: 'Coffee',
      imageUrl: '/images/cappuccino-latte.svg',
      basePriceIdr: 32_000,
      selectedOptions: [
        { groupName: 'Temperature', optionId: 'opt-iced', optionName: 'Iced', priceDeltaIdr: 0 },
        { groupName: 'Cup Size', optionId: 'opt-reg', optionName: 'Regular', priceDeltaIdr: 0 },
      ],
      quantity: 2,
      optionalRequest: 'Extra hot, separate sugar',
    },
    now + 1000,
  );
  assert.equal(state.items.length, 1);
  assert.equal(state.items[0]!.unitTotalIdr, 32_000);
  assert.equal(state.items[0]!.quantity, 2);
  assert.equal(state.items[0]!.optionalRequest, 'Extra hot, separate sugar');
  assert.equal(
    state.items[0]!.cartItemId,
    buildCartItemId(
      'prod-cappuccino',
      state.items[0]!.selectedOptions,
      'Extra hot, separate sugar',
    ),
  );

  // Add second distinct line (Croissant), then edit it into matching Cappuccino Iced/Regular/note -> merges cleanly without duplicates
  state = addItemToCart(
    state,
    {
      productId: 'prod-cappuccino',
      productName: 'Cappuccino Latte',
      categoryName: 'Coffee',
      imageUrl: '/images/cappuccino-latte.svg',
      basePriceIdr: 32_000,
      selectedOptions: [
        { groupName: 'Temperature', optionId: 'opt-hot', optionName: 'Hot', priceDeltaIdr: 0 },
      ],
      quantity: 1,
      optionalRequest: null,
    },
    now + 2000,
  );
  assert.equal(state.items.length, 2);
  const secondId = state.items[1]!.cartItemId;
  state = updateCartItem(
    state,
    secondId,
    {
      productId: 'prod-cappuccino',
      productName: 'Cappuccino Latte',
      categoryName: 'Coffee',
      imageUrl: '/images/cappuccino-latte.svg',
      basePriceIdr: 32_000,
      selectedOptions: [
        { groupName: 'Temperature', optionId: 'opt-iced', optionName: 'Iced', priceDeltaIdr: 0 },
        { groupName: 'Cup Size', optionId: 'opt-reg', optionName: 'Regular', priceDeltaIdr: 0 },
      ],
      quantity: 1,
      optionalRequest: 'Extra hot, separate sugar',
    },
    now + 3000,
  );
  assert.equal(state.items.length, 1);
  assert.equal(state.items[0]!.quantity, 3);
});
