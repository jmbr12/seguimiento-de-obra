/**
 * Cliente HTTP centralizado para la API REST (/api/v1).
 * Gestiona Bearer Token en memoria, renovación automática mediante cookie HttpOnly
 * (/api/v1/auth/refresh), descargas protegidas y carga segura de imágenes vía Blob URL.
 */

const RAW_API_BASE = (import.meta.env.VITE_API_BASE_URL || '/api/v1').replace(/\/+$/, '');

export class ApiError extends Error {
  public readonly status: number;
  public readonly detail: string;
  public readonly payload?: unknown;

  constructor(status: number, detail: string, payload?: unknown) {
    super(detail);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
    this.payload = payload;
  }
}

type AuthFailureListener = () => void;

class ApiClient {
  private accessToken: string | null = null;
  private refreshPromise: Promise<string | null> | null = null;
  private authFailureListeners = new Set<AuthFailureListener>();

  public setAccessToken(token: string | null): void {
    this.accessToken = token;
  }

  public getAccessToken(): string | null {
    return this.accessToken;
  }

  public onAuthFailure(listener: AuthFailureListener): () => void {
    this.authFailureListeners.add(listener);
    return () => {
      this.authFailureListeners.delete(listener);
    };
  }

  private notifyAuthFailure(): void {
    this.authFailureListeners.forEach((listener) => {
      try {
        listener();
      } catch {
        // Ignorar errores en listeners externos
      }
    });
  }

  private resolveUrl(
    path: string,
    params?: Record<string, string | number | undefined | null>
  ): string {
    let baseUrl: string;

    if (/^https?:\/\//i.test(path)) {
      baseUrl = path;
    } else {
      const normalizedPath = path.startsWith('/') ? path : `/${path}`;
      if (
        RAW_API_BASE.startsWith('/') &&
        (normalizedPath === RAW_API_BASE || normalizedPath.startsWith(`${RAW_API_BASE}/`))
      ) {
        baseUrl = normalizedPath;
      } else if (/^https?:\/\//i.test(RAW_API_BASE)) {
        const parsedBase = new URL(RAW_API_BASE);
        const basePathname = parsedBase.pathname.replace(/\/+$/, '');
        if (
          basePathname &&
          (normalizedPath === basePathname || normalizedPath.startsWith(`${basePathname}/`))
        ) {
          baseUrl = `${parsedBase.origin}${normalizedPath}`;
        } else {
          baseUrl = `${RAW_API_BASE}${normalizedPath}`;
        }
      } else {
        baseUrl = `${RAW_API_BASE}${normalizedPath}`;
      }
    }

    if (!params) {
      return baseUrl;
    }

    const searchParams = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        searchParams.set(key, String(value));
      }
    });

    const query = searchParams.toString();
    if (!query) {
      return baseUrl;
    }

    return `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}${query}`;
  }

  public async refreshAccessToken(): Promise<string | null> {
    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    this.refreshPromise = (async () => {
      try {
        const response = await fetch(this.resolveUrl('/auth/refresh'), {
          method: 'POST',
          credentials: 'include',
          headers: {
            Accept: 'application/json',
          },
        });

        if (!response.ok) {
          this.accessToken = null;
          return null;
        }

        const data = (await response.json()) as { access_token?: string };
        if (data.access_token) {
          this.accessToken = data.access_token;
          return data.access_token;
        }
        this.accessToken = null;
        return null;
      } catch {
        return null;
      } finally {
        this.refreshPromise = null;
      }
    })();

    return this.refreshPromise;
  }

  private isAuthEndpoint(path: string): boolean {
    return (
      path.includes('/auth/login') ||
      path.includes('/auth/refresh') ||
      path.includes('/auth/logout')
    );
  }

  private async requestRaw(
    method: string,
    path: string,
    options: {
      params?: Record<string, string | number | undefined | null>;
      body?: BodyInit;
      headers?: Record<string, string>;
      skipAuthRefresh?: boolean;
    } = {}
  ): Promise<Response> {
    const url = this.resolveUrl(path, options.params);

    const buildHeaders = (): Headers => {
      const headers = new Headers(options.headers);
      if (this.accessToken && !headers.has('Authorization')) {
        headers.set('Authorization', `Bearer ${this.accessToken}`);
      }
      return headers;
    };

    let response = await fetch(url, {
      method,
      credentials: 'include',
      headers: buildHeaders(),
      body: options.body,
    });

    if (
      response.status === 401 &&
      !options.skipAuthRefresh &&
      !this.isAuthEndpoint(path)
    ) {
      const newToken = await this.refreshAccessToken();
      if (newToken) {
        response = await fetch(url, {
          method,
          credentials: 'include',
          headers: buildHeaders(),
          body: options.body,
        });
      } else {
        this.notifyAuthFailure();
      }
    }

    if (!response.ok) {
      let detail = `Error HTTP ${response.status}`;
      let payload: unknown;
      const contentType = response.headers.get('content-type') || '';

      try {
        if (contentType.includes('application/json')) {
          payload = await response.json();
          if (payload && typeof payload === 'object' && 'detail' in payload) {
            const rawDetail = (payload as { detail: unknown }).detail;
            if (typeof rawDetail === 'string') {
              detail = rawDetail;
            } else if (Array.isArray(rawDetail)) {
              detail = rawDetail
                .map((item) =>
                  typeof item === 'object' && item && 'msg' in item
                    ? String((item as { msg: unknown }).msg)
                    : String(item)
                )
                .join('; ');
            }
          }
        } else {
          const text = await response.text();
          if (text.trim()) {
            detail = text.trim().slice(0, 240);
          }
        }
      } catch {
        // Mantener mensaje HTTP genérico
      }

      throw new ApiError(response.status, detail, payload);
    }

    return response;
  }

  public async get<T>(
    path: string,
    params?: Record<string, string | number | undefined>
  ): Promise<T> {
    const response = await this.requestRaw('GET', path, {
      params,
      headers: { Accept: 'application/json' },
    });
    return (await response.json()) as T;
  }

  public async post<T>(path: string, body?: unknown): Promise<T> {
    const response = await this.requestRaw('POST', path, {
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (response.status === 204) {
      return undefined as T;
    }
    const text = await response.text();
    return text ? (JSON.parse(text) as T) : (undefined as T);
  }

  public async postForm<T>(path: string, formData: FormData): Promise<T> {
    const response = await this.requestRaw('POST', path, {
      headers: {
        Accept: 'application/json',
      },
      body: formData,
    });
    return (await response.json()) as T;
  }

  public async patch<T>(path: string, body?: unknown): Promise<T> {
    const response = await this.requestRaw('PATCH', path, {
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return (await response.json()) as T;
  }

  public async delete(path: string): Promise<void> {
    await this.requestRaw('DELETE', path, {
      headers: { Accept: 'application/json' },
    });
  }

  public async fetchProtectedBlobUrl(path: string): Promise<string> {
    const response = await this.requestRaw('GET', path);
    const blob = await response.blob();
    return URL.createObjectURL(blob);
  }

  public async downloadProtectedFile(
    path: string,
    filename: string,
    params?: Record<string, string | undefined>
  ): Promise<void> {
    const response = await this.requestRaw('GET', path, { params });
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);

    try {
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = filename;
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      link.remove();
    } finally {
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
    }
  }
}

export const apiClient = new ApiClient();
