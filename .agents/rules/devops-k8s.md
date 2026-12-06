---
trigger: model_decision
description: "Apply when creating or editing Dockerfiles, CI/CD workflows, Compose files, Terraform/OpenTofu, Helm charts, Kubernetes manifests, or observability configs."
---

# DevOps, Kubernetes & SRE Rules (StarsGlu Cafe)

## 1. Container Security & Image Hardening
- Use multi-stage builds (`frontend`: Node build → Nginx Alpine; `backend`: TypeScript build → slim Node Alpine/Distroless).
- Run all containers as **non-root UID `1001`** with `readOnlyRootFilesystem: true` and `allowPrivilegeEscalation: false`.
- CI must run **Trivy** container vulnerability scanning and fail on any `CRITICAL` CVE.

## 2. Local & CI Docker Compose Parity
- `devops/compose.local.yaml` (Stage 2) and `devops/compose.ci.yaml` (Stage 3 `/playwright-ci`) must include: PostgreSQL 16, Redis 7, MinIO (auto-provisioned media bucket), Mailpit (`:1025` SMTP / `:8025` API), Backend API, and Frontend Nginx.
- Never hardcode production SMTP or DB credentials in Compose, Helm `values.yaml`, or Git; inject via environment/Kubernetes Secrets.

## 3. Kubernetes, Helm & Ingress (`@docs/Architecture.md §5.2`)
- Deploy `frontend` and `backend` with `replicas: 2+`, HorizontalPodAutoscaler (HPA), and PodDisruptionBudget (`minAvailable: 1`).
- Configure Backend liveness (`/healthz`), readiness (`/readyz` verifying PG + Redis + MinIO), and `SIGTERM` graceful shutdown (`15s` drain).
- Nginx Ingress for `/api/v1/cashier/orders/stream` MUST set `proxy-buffering: "off"` and `proxy-read-timeout: "3600"` so Cashier SSE streams never buffer or drop prematurely.

## 4. Observability & Backups
- Export OpenTelemetry traces, Pino structured JSON logs (Loki), and Prometheus `/metrics` (`orders_created_total`, `orders_auto_cancelled_total`, `sse_active_connections`, `otp_emails_sent_total`, HTTP latency histograms).
- Maintain the Kubernetes `CronJob` for encrypted daily PostgreSQL `pg_dump` to S3/MinIO backup storage.