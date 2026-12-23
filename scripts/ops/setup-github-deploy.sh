#!/usr/bin/env bash
# ONE-TIME setup that lets .github/workflows/deploy.yml release to Google Cloud without any stored key. Run it in Cloud Shell (or in Git Bash on Windows) as an owner of both projects:
#   bash scripts/ops/setup-github-deploy.sh
# Look without changing anything: bash scripts/ops/setup-github-deploy.sh check
# Safe to run again: it creates only what is missing. It never prints a secret.
# Afterwards GitHub can act in Google Cloud ONLY from deploy.yml on the main branch of this one repository.
set -euo pipefail
PROJECT="${GCP_PROJECT:-tori-appointments-d2r}"
DB_PROJECT="${DB_PROJECT:-d2r-management}"
DB_INSTANCE="${DB_INSTANCE:-d2r-shared-pg}"
REGION="${GCP_REGION:-us-central1}"
SERVICE="${CLOUD_RUN_SERVICE:-tori-appointments-staging}"
AR_REPO="${AR_REPO_NAME:-cloud-run-source-deploy}"
REPO="${GITHUB_REPO:-yotamfried-ux/Appointment-scheduling-system}"
POOL=github PROVIDER=tori-deploy ROLE=toriRelease
SA="tori-deployer@$PROJECT.iam.gserviceaccount.com"
DB_SECRET=TORI_DB_ADMIN_URL
KEY_SECRET=PAYMENTS_ENCRYPTION_KEY
# On Windows gcloud ends its lines with CR LF; a stray CR would end up inside names and addresses.
gcloud() { command gcloud "$@" | tr -d '\r'; }
has() { "$@" >/dev/null 2>&1; }
step() { printf '\n== %s\n' "$1"; }

command -v openssl >/dev/null || { echo "openssl is needed (it comes with Git Bash and with Cloud Shell); nothing was changed"; exit 1; }
[ -n "$(gcloud auth list --filter=status:ACTIVE --format='value(account)' 2>/dev/null)" ] || { echo "Sign in to Google first: gcloud auth login   (from PowerShell: bash -c \"gcloud auth login\"); nothing was changed"; exit 1; }

step "What is there today (nothing changes yet)"
gcloud run services describe "$SERVICE" --project="$PROJECT" --region="$REGION" --format='value(status.url)'
RUNTIME_SA="$(gcloud run services describe "$SERVICE" --project="$PROJECT" --region="$REGION" --format='value(spec.template.spec.serviceAccountName)')"
NUMBER="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')"
RUNTIME_SA="${RUNTIME_SA:-$NUMBER-compute@developer.gserviceaccount.com}"
SERVICE_JSON="$(mktemp)"; trap 'rm -f "$SERVICE_JSON"' EXIT
gcloud run services describe "$SERVICE" --project="$PROJECT" --region="$REGION" --format=json > "$SERVICE_JSON"
echo "Settings the release needs on the service ($KEY_SECRET is added below; anything else missing would stop the release):"
MANIFEST="$(dirname "$0")/../../docs/infrastructure/manifest.json"
if command -v node >/dev/null; then node "$(dirname "$0")/check-service.mjs" "$SERVICE_JSON" "$MANIFEST" 2>&1 && echo "nothing is missing" || true
elif command -v python3 >/dev/null; then # the same comparison, for a machine without Node; names only
  python3 -I - "$SERVICE_JSON" "$MANIFEST" <<'PY'
import json, sys
service, manifest = (json.load(open(p, encoding="utf-8")) for p in sys.argv[1:3])
names = {e["name"] for e in service["spec"]["template"]["spec"]["containers"][0].get("env", [])}
if "DATABASE_URL" in names: names.add("CLOUD_SQL_DATABASE_URL")  # the code accepts either name
missing = [n for n in manifest["required_env_vars"] if not n.startswith("NEXT_PUBLIC_") and n not in names]
print("missing: " + ", ".join(missing) if missing else "nothing is missing")
old = sorted(n for n in names if n.startswith(("ALLOW_", "SUPABASE_", "NEXT_PUBLIC_SUPABASE_", "VERCEL")))
if old: print("should not be there: " + ", ".join(old))
PY
else echo "could not check: neither node nor python3 is here"; fi
gcloud sql instances describe "$DB_INSTANCE" --project="$DB_PROJECT" --format='value(databaseVersion)'
echo "Cloud Build triggers that could also deploy (should be none):"
gcloud builds triggers list --project="$PROJECT" --format='value(name)' || true
if [ "${1:-}" = check ]; then # names only, nothing changes
  echo "Secrets:"; gcloud secrets list --project="$PROJECT" --format='value(name.basename())' | sed 's/^/  /' || true
  echo "Database users:"; gcloud sql users list --instance="$DB_INSTANCE" --project="$DB_PROJECT" --format='value(name)' | sed 's/^/  /' || true
  echo "Cloud Run jobs:"; gcloud run jobs list --project="$PROJECT" --region="$REGION" --format='value(metadata.name)' | sed 's/^/  /' || true
  echo "Scheduled jobs:"; gcloud scheduler jobs list --project="$PROJECT" --location="$REGION" --quiet --format='value(name.basename(),state,schedule)' < /dev/null | sed 's/^/  /' || true
  echo "gh signed in here: $(has gh auth status && echo yes || echo no)"
  echo; echo "Only checked; nothing was changed."; exit 0
fi
echo
echo "This will create in $PROJECT: service account tori-deployer, identity provider $POOL/$PROVIDER, secrets $DB_SECRET and $KEY_SECRET (if missing);"
echo "in $DB_PROJECT: a small role $ROLE (connect to the database, take a backup); and set $KEY_SECRET on $SERVICE; the scheduled jobs that are missing (reminders, e-mails, payments and so on start running); and, if you are signed in to gh, the two GitHub secrets."
read -r -p "Continue? (yes/no) " ok; [ "$ok" = yes ] || exit 1

step "Services"
gcloud services enable iamcredentials.googleapis.com sts.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com run.googleapis.com sqladmin.googleapis.com cloudscheduler.googleapis.com --project="$PROJECT"
gcloud services enable sqladmin.googleapis.com --project="$DB_PROJECT"

step "The deployer and what it may do"
has gcloud iam service-accounts describe "$SA" --project="$PROJECT" || { gcloud iam service-accounts create tori-deployer --project="$PROJECT" --display-name="GitHub Actions releases"; sleep 10; }
gcloud run services add-iam-policy-binding "$SERVICE" --project="$PROJECT" --region="$REGION" --member="serviceAccount:$SA" --role=roles/run.developer --quiet >/dev/null
gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$SA" --role=roles/run.viewer --condition=None --quiet >/dev/null
gcloud iam service-accounts add-iam-policy-binding "$RUNTIME_SA" --project="$PROJECT" --member="serviceAccount:$SA" --role=roles/iam.serviceAccountUser --quiet >/dev/null
has gcloud artifacts repositories describe "$AR_REPO" --project="$PROJECT" --location="$REGION" || gcloud artifacts repositories create "$AR_REPO" --project="$PROJECT" --location="$REGION" --repository-format=docker
gcloud artifacts repositories add-iam-policy-binding "$AR_REPO" --project="$PROJECT" --location="$REGION" --member="serviceAccount:$SA" --role=roles/artifactregistry.writer --quiet >/dev/null
has gcloud iam roles describe "$ROLE" --project="$DB_PROJECT" || gcloud iam roles create "$ROLE" --project="$DB_PROJECT" --title="Tori release" --permissions=cloudsql.instances.connect,cloudsql.instances.get,cloudsql.backupRuns.create --quiet
gcloud projects add-iam-policy-binding "$DB_PROJECT" --member="serviceAccount:$SA" --role="projects/$DB_PROJECT/roles/$ROLE" --condition=None --quiet >/dev/null

step "Secrets"
if ! has gcloud secrets describe "$DB_SECRET" --project="$PROJECT"; then
  echo "Address of the database for migrations, as the role that OWNS the tables of tori_db: postgres://USER:PASSWORD@localhost/tori_db"
  echo "(special characters in the password must be percent-encoded; nothing is shown while you paste)"
  echo "Or, if one of these secrets already holds that address, type: secret:NAME"
  gcloud secrets list --project="$PROJECT" --format='value(name.basename())' | sed 's/^/  /'
  read -r -s -p "> " url; echo
  if [[ "$url" == secret:* ]]; then url="$(gcloud secrets versions access latest --secret="${url#secret:}" --project="$PROJECT" | tr -d '\r\n')"; fi
  [[ "$url" =~ ^postgres(ql)?://[^@/]+@[^/]*/tori_db(\?.*)?$ ]] || { echo "That does not look like postgres://USER:PASSWORD@localhost/tori_db"; exit 1; }
  printf '%s' "$url" | gcloud secrets create "$DB_SECRET" --project="$PROJECT" --data-file=-; unset url
fi
has gcloud secrets describe "$KEY_SECRET" --project="$PROJECT" || openssl rand -base64 32 | tr -d '\n' | gcloud secrets create "$KEY_SECRET" --project="$PROJECT" --data-file=-
for s in "$DB_SECRET" tori-firebase-web-api-key NEXT_PUBLIC_LEGAL_CONTACT NEXT_PUBLIC_A11Y_CONTACT; do
  gcloud secrets add-iam-policy-binding "$s" --project="$PROJECT" --member="serviceAccount:$SA" --role=roles/secretmanager.secretAccessor --quiet >/dev/null
done
gcloud secrets add-iam-policy-binding "$KEY_SECRET" --project="$PROJECT" --member="serviceAccount:$RUNTIME_SA" --role=roles/secretmanager.secretAccessor --quiet >/dev/null
if ! gcloud run services describe "$SERVICE" --project="$PROJECT" --region="$REGION" --format=json | grep -q "\"name\": \"$KEY_SECRET\""; then
  gcloud run services update "$SERVICE" --project="$PROJECT" --region="$REGION" --update-secrets="$KEY_SECRET=$KEY_SECRET:latest" --quiet
fi

step "GitHub may act as the deployer, only from deploy.yml on main"
has gcloud iam workload-identity-pools describe "$POOL" --project="$PROJECT" --location=global || gcloud iam workload-identity-pools create "$POOL" --project="$PROJECT" --location=global --display-name="GitHub Actions"
CONDITION="assertion.repository == '$REPO' && assertion.ref == 'refs/heads/main' && assertion.workflow_ref == '$REPO/.github/workflows/deploy.yml@refs/heads/main'"
ACTION=create-oidc; ! has gcloud iam workload-identity-pools providers describe "$PROVIDER" --project="$PROJECT" --location=global --workload-identity-pool="$POOL" || ACTION=update-oidc
gcloud iam workload-identity-pools providers "$ACTION" "$PROVIDER" --project="$PROJECT" --location=global --workload-identity-pool="$POOL" \
  --issuer-uri=https://token.actions.githubusercontent.com --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository" --attribute-condition="$CONDITION"
gcloud iam service-accounts add-iam-policy-binding "$SA" --project="$PROJECT" --role=roles/iam.workloadIdentityUser --quiet >/dev/null \
  --member="principalSet://iam.googleapis.com/projects/$NUMBER/locations/global/workloadIdentityPools/$POOL/attribute.repository/$REPO"

step "Scheduled jobs (only the missing ones)"
EXISTING="$(gcloud scheduler jobs list --project="$PROJECT" --location="$REGION" --format='value(httpTarget.uri)')"
URL="$(gcloud run services describe "$SERVICE" --project="$PROJECT" --region="$REGION" --format='value(status.url)')"
CRON="$(gcloud secrets versions access latest --secret=CRON_SECRET --project="$PROJECT" | tr -d '\r\n')"
while read -r name schedule; do
  if grep -q "/api/jobs/$name\$" <<< "$EXISTING"; then echo "$name: exists"; continue; fi
  gcloud scheduler jobs create http "tori-$name" --project="$PROJECT" --location="$REGION" --schedule="$schedule" --time-zone=Etc/UTC --uri="$URL/api/jobs/$name" --http-method=POST \
    --headers="Authorization=Bearer $CRON" --attempt-deadline=90s --quiet >/dev/null </dev/null
  echo "$name: created"
done <<'JOBS'
outbox */5 * * * *
reminders */15 * * * *
waitlist */5 * * * *
payments */5 * * * *
maintenance 20 3 * * *
monitor */15 * * * *
JOBS
unset CRON
echo "(payments answers 404 until the first release)"

WIF="projects/$NUMBER/locations/global/workloadIdentityPools/$POOL/providers/$PROVIDER"
step "GitHub"
if has gh auth status && gh secret set GCP_WIF_PROVIDER --repo "$REPO" --body "$WIF" && gh secret set GCP_DEPLOYER_SA --repo "$REPO" --body "$SA"; then
  echo "Done. Both secrets are set in GitHub; nothing else to do here."
else
  cat <<DONE
Google Cloud is ready. Add these two in GitHub: https://github.com/$REPO/settings/secrets/actions -> New repository secret (they are names, not keys)
  GCP_WIF_PROVIDER   $WIF
  GCP_DEPLOYER_SA    $SA
DONE
fi
