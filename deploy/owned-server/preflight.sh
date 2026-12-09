#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
command -v docker >/dev/null
docker compose version
command -v git >/dev/null
printf 'Git revision: '; git rev-parse HEAD
test -s .env || { echo 'Create .env from environment.template.txt with isolated test database credentials.' >&2; exit 1; }
python3 - <<'PY'
from pathlib import Path
from urllib.parse import urlparse
p=Path('.env')
if p.stat().st_mode & 0o077: raise SystemExit('Run chmod 600 .env')
d={}
for line in p.read_text().splitlines():
    if '=' in line and not line.lstrip().startswith('#'):
        k,v=line.split('=',1); d[k.strip()]=v.strip().strip('"').strip("'")
for k in ('SUPABASE_URL','SUPABASE_PUBLISHABLE_KEY','SUPABASE_SERVICE_ROLE_KEY'):
    if not d.get(k): raise SystemExit('Missing '+k)
u=urlparse(d['SUPABASE_URL'])
if u.scheme not in ('http','https') or not u.hostname or u.hostname.endswith('.supabase.co') or u.hostname=='supabase.co':
    raise SystemExit('Use explicitly isolated self-hosted staging database; cloud URL rejected')
if d.get('MOYSKLAD_TOKEN'): raise SystemExit('Production financial integration must remain disabled')
if d.get('JARVIS_ENABLED','false')!='false' or d.get('ARTPRINT_WEB_INTAKE_ENABLED','false')!='false':
    raise SystemExit('JARVIS and public intake must remain disabled')
PY
docker compose config --quiet
echo 'Preflight OK. No containers started and no data changed.'
