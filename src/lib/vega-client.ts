import type {
  AdminOverviewResponse,
  ApiError,
  AuthUserResponse,
  CategoriesListResponse,
  CategoryResponse,
  CreateKitchenAccountRequest,
  CreateOrderRequest,
  CreateOrderResponse,
  CreateWaiterCallRequest,
  ItemsListResponse,
  KdsBoardResponse,
  LoginRequest,
  MenuItemResponse,
  MenuResponse,
  OkResponse,
  OpenTableVisitResponse,
  OrderDetailResponse,
  OrderResponse,
  RedeemVisitCodeRequest,
  ResolveWaiterCallRequest,
  StaffMemberResponse,
  StaffSetupRequest,
  TableResponse,
  TablesListResponse,
  UpdateOrderStatusRequest,
  UpsertCategoryRequest,
  UpsertMenuItemRequest,
  UpsertTableRequest,
  VisitGrantResponse,
  VisitStatusResponse,
  WaiterCallResponse,
} from './contract';

export class ApiClientError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const err = data as ApiError | null;
    throw new ApiClientError(err?.error || `Request failed (${res.status})`, res.status, err?.code);
  }

  return data as T;
}

/** The nextCursor of each kitchen board list; without one its first page is sent. */
export interface KdsBoardCursors {
  ordersAfter?: number | null;
  callsAfter?: number | null;
  recentAfter?: number | null;
}

function kdsBoardQuery(cursors: KdsBoardCursors): string {
  const params = new URLSearchParams();
  for (const name of ['ordersAfter', 'callsAfter', 'recentAfter'] as const) {
    const cursor = cursors[name];
    if (cursor) params.set(name, String(cursor));
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}

export const vegaClient = {
  getMenu(tableCode?: string): Promise<MenuResponse> {
    const qs = tableCode ? `?tableCode=${encodeURIComponent(tableCode)}` : '';
    return requestJson<MenuResponse>(`/api/menu${qs}`, { cache: 'no-store' });
  },

  getVisit(tableCode: string): Promise<VisitStatusResponse> {
    return requestJson<VisitStatusResponse>(`/api/visits?tableCode=${encodeURIComponent(tableCode)}`, {
      cache: 'no-store',
    });
  },

  redeemVisitCode(body: RedeemVisitCodeRequest): Promise<VisitGrantResponse> {
    return requestJson<VisitGrantResponse>('/api/visits', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  createOrder(body: CreateOrderRequest): Promise<CreateOrderResponse> {
    return requestJson<CreateOrderResponse>('/api/orders', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  getOrder(id: number, token: string): Promise<OrderDetailResponse> {
    return requestJson<OrderDetailResponse>(`/api/orders/${id}`, {
      cache: 'no-store',
      headers: { 'X-Order-Token': token },
    });
  },

  createWaiterCall(body: CreateWaiterCallRequest): Promise<WaiterCallResponse> {
    return requestJson<WaiterCallResponse>('/api/waiter-calls', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  login(body: LoginRequest): Promise<AuthUserResponse> {
    return requestJson<AuthUserResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  setupOwner(body: StaffSetupRequest): Promise<AuthUserResponse> {
    return requestJson<AuthUserResponse>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  createKitchenAccount(body: CreateKitchenAccountRequest): Promise<StaffMemberResponse> {
    return requestJson<StaffMemberResponse>('/api/admin/staff', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  logout(): Promise<OkResponse> {
    return requestJson<OkResponse>('/api/auth/logout', { method: 'POST' });
  },

  me(): Promise<AuthUserResponse> {
    return requestJson<AuthUserResponse>('/api/auth/me', { cache: 'no-store' });
  },

  getKdsBoard(cursors: KdsBoardCursors = {}): Promise<KdsBoardResponse> {
    return requestJson<KdsBoardResponse>(`/api/kds/orders${kdsBoardQuery(cursors)}`, { cache: 'no-store' });
  },

  updateOrderStatus(id: number, body: UpdateOrderStatusRequest): Promise<OrderResponse> {
    return requestJson<OrderResponse>(`/api/kds/orders/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },

  resolveWaiterCall(id: number, body: ResolveWaiterCallRequest): Promise<WaiterCallResponse> {
    return requestJson<WaiterCallResponse>(`/api/kds/waiter-calls/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },

  getAdminOverview(): Promise<AdminOverviewResponse> {
    return requestJson<AdminOverviewResponse>('/api/admin/overview', { cache: 'no-store' });
  },

  getCategories(): Promise<CategoriesListResponse> {
    return requestJson<CategoriesListResponse>('/api/admin/categories', { cache: 'no-store' });
  },

  createCategory(body: UpsertCategoryRequest): Promise<CategoryResponse> {
    return requestJson<CategoryResponse>('/api/admin/categories', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  updateCategory(id: number, body: UpsertCategoryRequest): Promise<CategoryResponse> {
    return requestJson<CategoryResponse>(`/api/admin/categories/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },

  deleteCategory(id: number): Promise<OkResponse> {
    return requestJson<OkResponse>(`/api/admin/categories/${id}`, { method: 'DELETE' });
  },

  getItems(): Promise<ItemsListResponse> {
    return requestJson<ItemsListResponse>('/api/admin/items', { cache: 'no-store' });
  },

  createItem(body: UpsertMenuItemRequest): Promise<MenuItemResponse> {
    return requestJson<MenuItemResponse>('/api/admin/items', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  updateItem(id: number, body: UpsertMenuItemRequest): Promise<MenuItemResponse> {
    return requestJson<MenuItemResponse>(`/api/admin/items/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },

  deleteItem(id: number): Promise<OkResponse> {
    return requestJson<OkResponse>(`/api/admin/items/${id}`, { method: 'DELETE' });
  },

  getTables(): Promise<TablesListResponse> {
    return requestJson<TablesListResponse>('/api/admin/tables', { cache: 'no-store' });
  },

  createTable(body: UpsertTableRequest): Promise<TableResponse> {
    return requestJson<TableResponse>('/api/admin/tables', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  updateTable(id: number, body: UpsertTableRequest): Promise<TableResponse> {
    return requestJson<TableResponse>(`/api/admin/tables/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },

  openTableVisit(id: number): Promise<OpenTableVisitResponse> {
    return requestJson<OpenTableVisitResponse>(`/api/admin/tables/${id}/visit`, { method: 'POST' });
  },

  deleteTable(id: number): Promise<OkResponse> {
    return requestJson<OkResponse>(`/api/admin/tables/${id}`, { method: 'DELETE' });
  },
};
