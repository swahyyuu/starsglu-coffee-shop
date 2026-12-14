# StarsGlu Cafe — Production Deployment, Cutover & Rollback Runbook

- **Target Chart:** `devops/helm/starsglu-cafe`
- **Production Overlay:** `devops/helm/starsglu-cafe/values-prod.yaml`
- **Local Windows Docker Desktop Overlay:** `devops/helm/starsglu-cafe/values-windows.yaml` (`cafe.starsglu.local`)
- **Namespace:** `starsglu-cafe` (adjust `--namespace` if deploying per environment)
- **Timezone & Currency:** `Asia/Jakarta` (`UTC+7`) | Integer IDR (`Rp`)

---

## 1. Pre-Flight Secret & Bucket Provisioning

All production credentials are injected via two separate Kubernetes `Secret` objects so the internet-facing API pods never mount backup encryption keys and the migration Job only receives `NODE_ENV` + `DATABASE_URL`. Never store secrets in `values.yaml`, `values-prod.yaml`, or Git.

### 1.1 Generate Cryptographic Secrets & Connection URLs

Run in a secure operator shell (do not log secret outputs to shared terminals):

```bash
export OTP_PEPPER="$(openssl rand -hex 32)"               # >= 32 chars (64 hex chars)
export TOTP_ENCRYPTION_KEY="$(openssl rand -hex 32)"      # Exact 32-byte AES-256-GCM key (64 hex chars)
export BACKUP_ENCRYPTION_PASSPHRASE="$(openssl rand -base64 32)"

# Provide target production store credentials (URL-encode passwords if they contain special chars)
export DATABASE_URL="postgresql://<pg_user>:<pg_password>@<pg_host>:5432/starsglu?sslmode=require"
export REDIS_URL="rediss://:<redis_password>@<redis_host>:6379"
export MINIO_ROOT_USER="<minio_app_user>"
export MINIO_ROOT_PASSWORD="<minio_app_password>"
export SMTP_USER="<smtp_username>"
export SMTP_PASS="<smtp_app_password>"

# Least-privilege S3 credentials scoped to PutObject on starsglu-pg-backups/* only
export BACKUP_S3_ACCESS_KEY="<backup_writer_access_key>"
export BACKUP_S3_SECRET_KEY="<backup_writer_secret_key>"
```

Verify runtime invariants before creating secrets:
- `OTP_PEPPER` length is `>= 32` chars and contains no dev/placeholder patterns.
- `TOTP_ENCRYPTION_KEY` is 64 hex chars (32 bytes), distinct from `OTP_PEPPER` and `BACKUP_ENCRYPTION_PASSPHRASE`.
- `REDIS_URL` uses `redis://` or `rediss://` with non-empty password credentials (`validateProductionRedisUrl`).

### 1.2 Create Namespace & Isolated Kubernetes Secrets

```bash
kubectl create namespace starsglu-cafe --dry-run=client -o yaml | kubectl apply -f -
kubectl label namespace starsglu-cafe kubernetes.io/metadata.name=starsglu-cafe --overwrite

# 1. Application & Migration Secret (referenced by secrets.existingSecret: "starsglu-cafe-secret")
kubectl -n starsglu-cafe create secret generic starsglu-cafe-secret \
  --from-literal=DATABASE_URL="$DATABASE_URL" \
  --from-literal=REDIS_URL="$REDIS_URL" \
  --from-literal=OTP_PEPPER="$OTP_PEPPER" \
  --from-literal=TOTP_ENCRYPTION_KEY="$TOTP_ENCRYPTION_KEY" \
  --from-literal=MINIO_ROOT_USER="$MINIO_ROOT_USER" \
  --from-literal=MINIO_ROOT_PASSWORD="$MINIO_ROOT_PASSWORD" \
  --from-literal=SMTP_USER="$SMTP_USER" \
  --from-literal=SMTP_PASS="$SMTP_PASS" \
  --dry-run=client -o yaml | kubectl apply -f -

# 2. Isolated Backup CronJob Secret (referenced by backup.existingSecret: "starsglu-cafe-backup-secret")
kubectl -n starsglu-cafe create secret generic starsglu-cafe-backup-secret \
  --from-literal=BACKUP_S3_ACCESS_KEY="$BACKUP_S3_ACCESS_KEY" \
  --from-literal=BACKUP_S3_SECRET_KEY="$BACKUP_S3_SECRET_KEY" \
  --from-literal=BACKUP_ENCRYPTION_PASSPHRASE="$BACKUP_ENCRYPTION_PASSPHRASE" \
  --dry-run=client -o yaml | kubectl apply -f -
```

### 1.3 MinIO / S3 Bucket Policy Verification

Ensure object storage buckets match the least-privilege layout before deploy:
- `starsglu-media`: bucket root set to `private` (`none`); **only** `starsglu-media/products` has anonymous `download` (`s3:GetObject`) policy for `/media/products/*` Ingress reads.
- `starsglu-pg-backups`: strictly `private`; accessible only by the dedicated `BACKUP_S3_ACCESS_KEY` service account.

---

## 2. TLS Certificate & `ingress-nginx` Controller ConfigMap Setup

### 2.1 `ingress-nginx` Controller ConfigMap

The Helm chart avoids `configuration-snippet` annotations and keeps `ingressControllerConfig.create: false` by default (`devops/helm/starsglu-cafe/templates/ingress-nginx-controller-config.yaml`). Configure the cluster `ingress-nginx-controller` `ConfigMap` (in `ingress-nginx` namespace) for your edge topology **before** cutover:

- **Behind a trusted Cloud Load Balancer / CDN:** set `use-forwarded-headers: "true"` and restrict `proxy-real-ip-cidr` strictly to your LB/CDN/VPC CIDRs so external clients cannot spoof `X-Forwarded-For` against Fastify `TRUST_PROXY=1`.
- **Directly internet-facing `ingress-nginx`:** set `use-forwarded-headers: "false"`.
- Always keep `allow-snippet-annotations: "false"` and HSTS enabled:

```bash
kubectl -n ingress-nginx patch configmap ingress-nginx-controller --type merge -p '{
  "data": {
    "use-forwarded-headers": "true",
    "proxy-real-ip-cidr": "10.0.0.0/8,172.16.0.0/12,192.168.0.0/16",
    "allow-snippet-annotations": "false",
    "hsts": "true",
    "hsts-max-age": "31536000",
    "hsts-include-subdomains": "true"
  }
}'
```

*(If Helm should manage that ConfigMap directly, set `ingressControllerConfig.create=true` and customize `proxyRealIpCidr` / `useForwardedHeaders` in `values-prod.yaml`.)*

Ensure namespace labels exist for `NetworkPolicy` selectors (`ingress-nginx`, `monitoring`, `kube-system`):

```bash
kubectl get ns ingress-nginx monitoring kube-system --show-labels
```

### 2.2 DNS & Cert-Manager TLS Verification

1. Point DNS (`cafe.starsglu.id`) to the `ingress-nginx` LoadBalancer external IP/hostname.
2. Verify the `ClusterIssuer` (`letsencrypt-prod` by default in `values-prod.yaml`) is `Ready=True`:
   ```bash
   kubectl get clusterissuer letsencrypt-prod
   ```
3. After `helm upgrade --install`, confirm TLS certificate issuance:
   ```bash
   kubectl -n starsglu-cafe get certificate,secret starsglu-cafe-tls
   kubectl -n starsglu-cafe describe certificate starsglu-cafe-tls
   ```

---

## 3. Customize `values-prod.yaml` & Deploy via Helm

Before running `helm upgrade --install`, review and customize `devops/helm/starsglu-cafe/values-prod.yaml` for the target cluster:
- Pin `backend.image.tag`, `frontend.image.tag`, and `backup.image.tag` to immutable release tags or `@sha256` digests.
- Confirm `config.corsOrigins`, `config.publicAppUrl`, `config.minioPublicUrl`, and `ingress.host` match the production domain.
- Narrow `networkPolicy.smtpEgressCidr` to your real SMTP relay `/32` CIDR.
- Set `dataStores.{postgres,redis,minio}.{namespace,cidr,podLabels}` to match your cluster/managed store topology.

### 3.1 Pre-Deploy Helm Validation

```bash
helm lint devops/helm/starsglu-cafe -f devops/helm/starsglu-cafe/values-prod.yaml
helm template starsglu-cafe devops/helm/starsglu-cafe \
  -n starsglu-cafe \
  -f devops/helm/starsglu-cafe/values-prod.yaml \
  --set monitoring.prometheusRule.create=true > /tmp/starsglu-prod.yaml
```

### 3.2 `helm upgrade --install` & Pre-Upgrade DB Migration Hook

Deploy (add `--set monitoring.prometheusRule.create=true` when Prometheus Operator `PrometheusRule` CRDs are installed):

```bash
helm upgrade --install starsglu-cafe devops/helm/starsglu-cafe \
  --namespace starsglu-cafe \
  --create-namespace \
  -f devops/helm/starsglu-cafe/values-prod.yaml \
  --set monitoring.prometheusRule.create=true \
  --wait \
  --timeout 10m
```

Verify the `pre-install,pre-upgrade` database migration hook (`starsglu-cafe-migrate-<revision>`, running `node dist/infra/migrate.js`) and rollout status:

```bash
# Watch migration hook execution during/after Helm release
kubectl -n starsglu-cafe get jobs,pods -l app.kubernetes.io/name=starsglu-migrate
kubectl -n starsglu-cafe logs -l app.kubernetes.io/name=starsglu-migrate --tail=100

# Confirm both deployments are Ready (replicas: 2+)
kubectl -n starsglu-cafe rollout status deployment/starsglu-cafe-backend --timeout=5m
kubectl -n starsglu-cafe rollout status deployment/starsglu-cafe-frontend --timeout=5m
kubectl -n starsglu-cafe get pods,pdb,hpa,ingress
```

*(Note: `helm.sh/hook-delete-policy: before-hook-creation,hook-succeeded` deletes the migration Job automatically after it succeeds; failed migration Jobs remain for inspection.)*

---

## 4. Post-Deploy Smoke Checks

Run these read-only checks immediately after cutover (replace `https://cafe.starsglu.id` with your Ingress host):

1. **Backend Liveness (`/healthz`), Dependency Readiness (`/readyz`) & Prometheus (`/metrics`):**
   ```bash
   curl -fsS https://cafe.starsglu.id/api/v1/menu | head -c 200
   kubectl -n starsglu-cafe exec deploy/starsglu-cafe-backend -- \
     node -e "fetch('http://127.0.0.1:3000/healthz').then(async r => { console.log(r.status, await r.text()); process.exit(r.ok ? 0 : 1); })"
   kubectl -n starsglu-cafe exec deploy/starsglu-cafe-backend -- \
     node -e "fetch('http://127.0.0.1:3000/readyz').then(async r => { console.log(r.status, await r.text()); process.exit(r.ok ? 0 : 1); })"
   kubectl -n starsglu-cafe exec deploy/starsglu-cafe-backend -- \
     node -e "fetch('http://127.0.0.1:3000/metrics').then(async r => { const t = await r.text(); console.log(r.status, r.headers.get('content-type')); console.log(t.split('\n').filter(l => /^(# TYPE (http_request_duration_seconds|orders_auto_cancelled_total|order_lookup_failures_total)|http_request_duration_seconds_count|orders_auto_cancelled_total|order_lookup_failures_total)/.test(l)).join('\n')); process.exit(r.ok ? 0 : 1); })"
   ```
   Expected: `/healthz` returns `200 {"status":"ok","service":"starsglu-backend",...}`, `/readyz` returns `200 {"status":"ready","checks":{"postgres":true,"redis":true,"minio":true}}`, and `/metrics` (internal-only, unexposed on public Ingress and restricted via `NetworkPolicy` to the monitoring namespace) returns `200` `text/plain; version=0.0.4; charset=utf-8` with `http_request_duration_seconds_count`, `orders_auto_cancelled_total`, `order_lookup_failures_total`, and Node.js process metrics.

2. **Product Media Proxy (`/media/products/`):**
   Upload or inspect a product image in Admin Products, then verify `GET` / `HEAD` through Ingress:
   ```bash
   curl -fsSI "https://cafe.starsglu.id/media/products/<image-uuid>.webp"
   ```
   Expected: `HTTP/2 200`, image `Content-Type` (`image/webp` / `image/png` / `image/jpeg`, never `text/html`), and `X-Content-Type-Options: nosniff`.

3. **Cashier SSE Stream (`/api/v1/cashier/orders/stream`) & Security/CORS Headers:**
   ```bash
   # Security headers on SPA root
   curl -fsSI https://cafe.starsglu.id/ | grep -iE "strict-transport-security|x-frame-options|x-content-type-options|content-security-policy"

   # Untrusted Origin must NOT receive Access-Control-Allow-Origin
   curl -sSI -H "Origin: https://evil.example" https://cafe.starsglu.id/api/v1/menu | grep -i "access-control-allow-origin" || echo "CORS OK: untrusted origin blocked"

   # Authenticated Cashier/Developer SSE stream check (use a valid session cookie)
   curl -N -sS --max-time 15 -H "Cookie: starsglu_staff_sid=<STAFF_SID>" \
     https://cafe.starsglu.id/api/v1/cashier/orders/stream
   ```
   Expected: `Content-Type: text/event-stream`, immediate `connected` / heartbeat frame without nginx response buffering.

4. **Live SMTP Email-OTP Delivery Check:**
   In `/admin/staff` (as `ADMIN` or `DEVELOPER`), create a test Cashier account or trigger OTP verification and confirm the 6-digit OTP email arrives in the real mailbox from `SMTP_FROM`, completes verification, and test-deactivates cleanly afterward.

---

## 5. Encrypted Backup & Restore Verification Drill

Daily automated backups run at `02:00 WIB` (`19:00 UTC` via `backup.schedule: "0 19 * * *"`) using `starsglu-cafe-pg-backup` (`pg_dump` -> `gzip` -> `openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt` + `.sha256` checksum uploaded to `starsglu-pg-backups/postgres/`).

### 5.1 Trigger an On-Demand Backup Job

```bash
kubectl -n starsglu-cafe create job --from=cronjob/starsglu-cafe-pg-backup starsglu-backup-drill-$(date +%Y%m%d%H%M)
kubectl -n starsglu-cafe wait --for=condition=complete job -l job-name -l app.kubernetes.io/component=backup --timeout=5m
```

### 5.2 Download, Verify Checksum, Decrypt & Restore into Isolated Verification DB

Run in a secure SRE workspace with access to the backup bucket and `BACKUP_ENCRYPTION_PASSPHRASE`:

```bash
STAMP="<YYYYMMDDTHHMMSSZ>"
mc --config-dir /tmp/.mc cp "backup/starsglu-pg-backups/postgres/starsglu-${STAMP}.sql.gz.enc" .
mc --config-dir /tmp/.mc cp "backup/starsglu-pg-backups/postgres/starsglu-${STAMP}.sql.gz.enc.sha256" .

# 1. Verify SHA-256 integrity
sha256sum -c "starsglu-${STAMP}.sql.gz.enc.sha256"

# 2. Decrypt using the exact PBKDF2 parameters from backup-cronjob.yaml
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 \
  -in "starsglu-${STAMP}.sql.gz.enc" \
  -out "starsglu-${STAMP}.sql.gz" \
  -pass env:BACKUP_ENCRYPTION_PASSPHRASE

# 3. Decompress and restore into an isolated temporary database
gunzip "starsglu-${STAMP}.sql.gz"
psql "$ADMIN_POSTGRES_URL" -c "DROP DATABASE IF EXISTS starsglu_restore_verify;"
psql "$ADMIN_POSTGRES_URL" -c "CREATE DATABASE starsglu_restore_verify;"
psql "${ADMIN_POSTGRES_BASE_URL}/starsglu_restore_verify" -v ON_ERROR_STOP=1 -f "starsglu-${STAMP}.sql"
```

### 5.3 Audit & Financial Parity Verification

Compare live production DB vs `starsglu_restore_verify` across financial and immutable audit tables:

```sql
SELECT
  (SELECT COUNT(*) FROM invoices) AS invoice_count,
  (SELECT COALESCE(SUM(final_total_idr), 0) FROM invoices) AS total_gross_idr,
  (SELECT COUNT(*) FROM order_audit_logs) AS order_audit_count,
  (SELECT COUNT(*) FROM product_audit_logs) AS product_audit_count,
  (SELECT COUNT(*) FROM sales_report_export_logs) AS sales_export_count,
  (SELECT COUNT(*) FROM staff_audit_logs) AS staff_audit_count,
  (SELECT COUNT(*) FROM coupon_audit_logs) AS coupon_audit_count;
```

Drop the temporary database and shred decrypted artifacts once verified:

```bash
psql "$ADMIN_POSTGRES_URL" -c "DROP DATABASE IF EXISTS starsglu_restore_verify;"
rm -f "starsglu-${STAMP}.sql" "starsglu-${STAMP}.sql.gz.enc" "starsglu-${STAMP}.sql.gz.enc.sha256"
```

---

## 6. Helm Rollback & Recovery Procedures

### 6.1 Application / Chart Rollback

1. Inspect release history and locate the last healthy revision:
   ```bash
   helm history starsglu-cafe -n starsglu-cafe
   ```
2. Roll back to revision `<N>` and wait for pods to become ready:
   ```bash
   helm rollback starsglu-cafe <N> -n starsglu-cafe --wait --timeout 5m
   ```
   *(Note: Database migrations `001`–`010` are forward-only additive SQL migrations tracked in `schema_migrations`. Before rolling back an application version across a future breaking schema change, verify backward compatibility or restore PostgreSQL from the pre-cutover encrypted `pg_dump` snapshot taken in Section 5.)*
3. Re-verify pod health, `/readyz`, and `/api/v1/cashier/orders/stream`:
   ```bash
   kubectl -n starsglu-cafe get pods
   kubectl -n starsglu-cafe rollout status deployment/starsglu-cafe-backend
   kubectl -n starsglu-cafe rollout status deployment/starsglu-cafe-frontend
   ```

### 6.2 Alert Triage Quick Reference

| Alert | Likely Cause | Immediate Action |
| :--- | :--- | :--- |
| `StarsGluBackendDown` / `StarsGluBackendReadinessDegraded` | Backend crashloop or `/readyz` failing (`postgres`, `redis`, or `minio`) | `kubectl -n starsglu-cafe logs deploy/starsglu-cafe-backend --tail=100`; check DB/Redis/MinIO connectivity and `NetworkPolicy` |
| `StarsGluHigh5xxRate` | Application `5xx` spike > `2%` over `5m` | Inspect Loki/Pod JSON logs for `statusCode >= 500`; roll back if introduced by recent release |
| `StarsGluOrderLookupFailureSpike` | `>= 100` `/api/v1/orders/lookup/:receiptCode` `404`s in `10m` (`ORDER_LOOKUP_FAILURE_SPIKE`) | Check Loki logs for `event="ORDER_LOOKUP_FAILURE_SPIKE"` and `client_ip`; verify `ingress-nginx` rate limits and `proxy-real-ip-cidr` |
| `StarsGluHighUnpaidAutoCancelAnomaly` | `>= 20` unpaid orders auto-cancelled in `15m` | Check for checkout spam or QRIS `001–199` pool exhaustion; inspect `client_ip` / `guest_session_id` activity |
| `StarsGluBackupCronJobFailed` | Scheduled `pg_dump` or S3 upload failure | `kubectl -n starsglu-cafe logs job/<failed-backup-job>`; verify `starsglu-cafe-backup-secret` and backup bucket connectivity |
