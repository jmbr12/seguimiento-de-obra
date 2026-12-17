# ==============================================================================
# Dockerfile multi-etapa (no-root) — Frontend PWA React + Visor GIS + Nginx
# Contexto de construcción: raíz del proyecto (docker build -f frontend/Dockerfile .)
# ==============================================================================

# --- Etapa 1: Compilación del bundle SPA + PWA con Vite ---
FROM node:22-alpine AS builder

WORKDIR /app

ARG VITE_API_BASE_URL=/api/v1
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}

COPY frontend/package.json frontend/package-lock.json* ./

RUN if [ -f package-lock.json ]; then \
        npm ci --no-audit --no-fund; \
    else \
        npm install --no-audit --no-fund; \
    fi

COPY frontend/ ./

RUN npm run build


# --- Etapa 2: Servidor web Nginx 1.27 Alpine en ejecución no-root ---
FROM nginx:1.27-alpine AS runtime

# Ajustes para ejecutar el proceso maestro y los workers bajo el usuario no-root `nginx`
RUN sed -i '/^user /d' /etc/nginx/nginx.conf && \
    sed -i 's|^pid .*;|pid /tmp/nginx.pid;|g' /etc/nginx/nginx.conf && \
    mkdir -p /var/cache/nginx /var/log/nginx /data/media && \
    chown -R nginx:nginx /var/cache/nginx /var/log/nginx /etc/nginx/conf.d /usr/share/nginx/html && \
    chmod 0755 /data/media

COPY --from=builder --chown=nginx:nginx /app/dist /usr/share/nginx/html
COPY --chown=nginx:nginx deploy/nginx/default.conf /etc/nginx/conf.d/default.conf

USER nginx

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD ["wget", "-q", "--spider", "http://127.0.0.1:8080/healthz"]

CMD ["nginx", "-g", "daemon off;"]
