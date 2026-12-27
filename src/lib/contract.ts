// Shared API contract for UstaWork Vega (Single-Tenant, TRY tax-inclusive KDV dahil, EN/TR)

export type Locale = 'en' | 'tr';

export type DietaryTag = 'vegan' | 'vegetarian' | 'gluten_free' | 'spicy';

export type AllergenCode = 'gluten' | 'dairy' | 'nuts' | 'eggs' | 'soy' | 'sesame';

export type OrderStatus = 'pending' | 'preparing' | 'ready' | 'served' | 'cancelled';

export type WaiterCallKind = 'waiter' | 'bill';

export type WaiterCallStatus = 'open' | 'acknowledged' | 'resolved';

export type StaffRole = 'admin' | 'kitchen';

export type TableZone = 'main_hall' | 'garden';

// Derived on the server: an unresolved bill call wins, then what staff set by
// hand. Otherwise a table is occupied from its first order that is not cancelled
// until its bill call is resolved or staff set it to available.
export type TableOccupancy = 'available' | 'occupied' | 'bill_requested';

// The restaurant's day and hours are always those of this time zone
export const RESTAURANT_TIME_ZONE = 'Europe/Istanbul';

export interface ApiError {
  error: string;
  code?: string;
}

export interface OkResponse {
  ok: true;
}

export interface RestaurantTableDto {
  id: number;
  code: string;
  labelEn: string;
  labelTr: string;
  seats: number;
  zone: TableZone;
  active: boolean;
}

export interface MenuCategoryDto {
  id: number;
  slug: string;
  nameEn: string;
  nameTr: string;
  sortOrder: number;
  active: boolean;
}

export interface MenuModifierDto {
  id: number;
  itemId: number;
  nameEn: string;
  nameTr: string;
  priceKurus: number;
  isDefault: boolean;
}

export interface MenuItemDto {
  id: number;
  categoryId: number;
  slug: string;
  nameEn: string;
  nameTr: string;
  descriptionEn: string;
  descriptionTr: string;
  priceKurus: number;
  photoUrl: string;
  dietaryTags: DietaryTag[];
  allergens: AllergenCode[];
  available: boolean;
  sortOrder: number;
  modifiers: MenuModifierDto[];
}

// GET /api/menu?tableCode=...
export interface MenuResponse {
  currency: 'TRY';
  taxInclusive: true;
  table: RestaurantTableDto | null;
  categories: MenuCategoryDto[];
  items: MenuItemDto[];
}

export interface CreateOrderItemInput {
  menuItemId: number;
  quantity: number;
  modifierIds: number[];
}

// POST /api/orders
export interface CreateOrderRequest {
  tableCode: string;
  notes?: string;
  idempotencyKey: string;
  items: CreateOrderItemInput[];
}

export interface OrderItemDto {
  id: number;
  menuItemId: number;
  nameEn: string;
  nameTr: string;
  unitPriceKurus: number;
  quantity: number;
  modifiers: Array<{
    id: number;
    nameEn: string;
    nameTr: string;
    priceKurus: number;
  }>;
  lineTotalKurus: number;
}

export interface OrderDto {
  id: number;
  orderNumber: string;
  tableCode: string;
  tableLabelEn: string;
  tableLabelTr: string;
  status: OrderStatus;
  totalKurus: number;
  notes: string;
  createdAt: string;
  updatedAt: string;
  items: OrderItemDto[];
}

// POST /api/orders -> 201
export interface CreateOrderResponse {
  order: OrderDto;
  trackingToken: string;
}

// GET /api/orders/[id]?token=...
export interface OrderDetailResponse {
  order: OrderDto;
}

// POST /api/waiter-calls
export interface CreateWaiterCallRequest {
  tableCode: string;
  kind: WaiterCallKind;
  note?: string;
}

export interface WaiterCallDto {
  id: number;
  tableCode: string;
  tableLabelEn: string;
  tableLabelTr: string;
  kind: WaiterCallKind;
  status: WaiterCallStatus;
  note: string;
  createdAt: string;
  resolvedAt: string | null;
}

// POST /api/waiter-calls -> 201
export interface WaiterCallResponse {
  call: WaiterCallDto;
}

export interface StaffUserDto {
  id: number;
  email: string;
  name: string;
  role: StaffRole;
}

// POST /api/auth/login
export interface LoginRequest {
  email: string;
  password: string;
}

// GET /api/auth/me, POST /api/auth/login
export interface AuthUserResponse {
  user: StaffUserDto;
}

export const MIN_STAFF_PASSWORD_LENGTH = 10;
export const MAX_STAFF_PASSWORD_LENGTH = 200;

// POST /api/auth/setup -> 201 AuthUserResponse with a session cookie.
// Creates the first administrator, only while no staff account exists and only
// with the setup code from the server log. The role is never read from the body.
export interface StaffSetupRequest {
  setupCode: string;
  name: string;
  email: string;
  password: string;
}

export interface StaffMemberDto extends StaffUserDto {
  active: boolean;
  createdAt: string;
}

// GET /api/admin/staff
export interface StaffListResponse {
  staff: StaffMemberDto[];
}

// POST /api/admin/staff -> 201. The account always gets the kitchen role.
export interface CreateKitchenAccountRequest {
  name: string;
  email: string;
  password: string;
}

export interface StaffMemberResponse {
  member: StaffMemberDto;
}

// GET /api/kds/orders
export interface KdsBoardResponse {
  orders: OrderDto[];
  waiterCalls: WaiterCallDto[];
}

// PATCH /api/kds/orders/[id]/status
export interface UpdateOrderStatusRequest {
  status: OrderStatus;
}

export interface OrderResponse {
  order: OrderDto;
}

// PATCH /api/kds/waiter-calls/[id]
export interface ResolveWaiterCallRequest {
  status: 'acknowledged' | 'resolved';
}

// GET /api/admin/overview
export interface AdminOverviewResponse {
  todayOrderCount: number;
  todayRevenueKurus: number;
  activeOrderCount: number;
  // Unresolved waiter and bill calls together, and by kind
  openWaiterCallCount: number;
  openCallCounts: Record<WaiterCallKind, number>;
  // Active tables that are occupied or asked for the bill, of all active tables
  tablesOccupied: number;
  tablesTotal: number;
  itemsAvailable: number;
  itemsTotal: number;
  statusCounts: Record<OrderStatus, number>;
  // Today's non-cancelled orders grouped by hour (0-23), restaurant time
  hourlyOrders: Array<{ hour: number; count: number }>;
  // Best sellers of today only, restaurant time
  topItems: Array<{
    menuItemId: number;
    nameEn: string;
    nameTr: string;
    quantitySold: number;
    revenueKurus: number;
  }>;
  recentOrders: OrderDto[];
  openCalls: WaiterCallDto[];
}

// GET /api/admin/categories
export interface CategoriesListResponse {
  categories: MenuCategoryDto[];
}

// POST /api/admin/categories, PATCH /api/admin/categories/[id]
export interface UpsertCategoryRequest {
  slug: string;
  nameEn: string;
  nameTr: string;
  sortOrder: number;
  active: boolean;
}

export interface CategoryResponse {
  category: MenuCategoryDto;
}

// GET /api/admin/items
export interface ItemsListResponse {
  items: MenuItemDto[];
  categories: MenuCategoryDto[];
}

export interface UpsertModifierInput {
  // The id of a modifier the item already has. Without one a new modifier is
  // added; a modifier of the item that is not sent is removed.
  id?: number;
  nameEn: string;
  nameTr: string;
  priceKurus: number;
  isDefault: boolean;
}

// POST /api/admin/items, PATCH /api/admin/items/[id]
export interface UpsertMenuItemRequest {
  categoryId: number;
  slug: string;
  nameEn: string;
  nameTr: string;
  descriptionEn: string;
  descriptionTr: string;
  priceKurus: number;
  photoUrl: string;
  dietaryTags: DietaryTag[];
  allergens: AllergenCode[];
  available: boolean;
  sortOrder: number;
  modifiers: UpsertModifierInput[];
}

export interface MenuItemResponse {
  item: MenuItemDto;
}

export interface AdminTableDto extends RestaurantTableDto {
  occupancy: TableOccupancy;
}

// GET /api/admin/tables
export interface TablesListResponse {
  tables: AdminTableDto[];
  appUrl: string;
}

// POST /api/admin/tables, PATCH /api/admin/tables/[id]
export interface UpsertTableRequest {
  code: string;
  labelEn: string;
  labelTr: string;
  seats: number;
  // Without a zone a new table is in the main hall and an existing one stays
  zone?: TableZone;
  // Send it only when staff changed the status by hand: 'available' ends the
  // visit. Without it the status stays what the orders and calls make it.
  occupancy?: TableOccupancy;
  active: boolean;
}

export interface TableResponse {
  table: AdminTableDto;
}
