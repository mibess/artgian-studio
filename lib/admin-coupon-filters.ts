export const couponStatusLabels = {
  active: "Ativo",
  scheduled: "Agendado",
  exhausted: "Esgotado / reservado",
  expired: "Expirado",
  inactive: "Inativo",
} as const;

type CouponStatus = keyof typeof couponStatusLabels;

export type CouponFilters = {
  q: string;
  source: "admin" | "game" | "";
  status: CouponStatus | "";
  page: number;
};

function firstString(value: unknown) {
  const item: unknown = Array.isArray(value) ? value[0] : value;
  return typeof item === "string" ? item : "";
}

function isCouponStatus(value: string): value is CouponStatus {
  return Object.hasOwn(couponStatusLabels, value);
}

export function readCouponFilters(params: {
  q?: unknown;
  source?: unknown;
  status?: unknown;
  page?: unknown;
}): CouponFilters {
  const source = firstString(params.source);
  const status = firstString(params.status);
  const page = Number(firstString(params.page));

  return {
    q: firstString(params.q).trim().toUpperCase().slice(0, 40),
    source: source === "admin" || source === "game" ? source : "",
    status: isCouponStatus(status) ? status : "",
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  };
}

export function couponFilterParams({ q, source, status, page }: CouponFilters) {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (source) params.set("source", source);
  if (status) params.set("status", status);
  if (page > 1) params.set("page", String(page));
  return params;
}
