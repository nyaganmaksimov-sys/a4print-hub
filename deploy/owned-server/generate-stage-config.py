#!/usr/bin/env python3
"""Generate isolated config overlays only. Never publish source checkout."""
import argparse
import base64
import json
import re
from pathlib import Path
from urllib.parse import urlsplit

def origin(value):
    u = urlsplit(value)
    if u.scheme != 'https' or not u.hostname or u.username or u.password or u.path not in ('','/') or u.query or u.fragment:
        raise ValueError('Expected HTTPS origin')
    if not u.hostname.endswith('.test'):
        raise ValueError('Use dedicated reserved .test staging hostname')
    return u.scheme + '://' + u.netloc

def public_key(value):
    if re.fullmatch(r'sb_publishable_[A-Za-z0-9_-]+', value):
        return value
    try:
        parts = value.split('.')
        if len(parts) != 3: raise ValueError()
        payload = json.loads(base64.urlsafe_b64decode(parts[1] + '=' * (-len(parts[1]) % 4)))
        if payload.get('role') == 'anon': return value
    except Exception:
        pass
    raise ValueError('Only publishable or legacy anon browser keys allowed')

def once(s, a, b):
    if s.count(a) != 1: raise ValueError('Expected source anchor changed: ' + a[:70])
    return s.replace(a,b,1)

def transform(s, module, host, key):
    pattern = r'window\.A4PRINT_CONFIG\s*=\s*\{[^}]*\};'
    config = 'window.A4PRINT_CONFIG = ' + json.dumps(dict(supabaseUrl=host, supabasePublishableKey=key,apiBaseUrl=host,environment='staging')) + ';'
    s, count = re.subn(pattern, lambda _:config, s, count=1)
    if count != 1: raise ValueError('Configuration anchor missing')
    if module == 'admin':
        start=s.index('(function installA4ApiRouting(){')
        end=s.index('window.A4SupabaseFetch = async function',start)
        s=s[:start]+s[end:]
        start=s.index('window.A4SupabaseFetch = async function')
        end=s.index('(function loadHubUi()',start)
        s=s[:start]+"window.A4SupabaseFetch = (input,init) => fetch(input,init);\n\n"+s[end:]
    else:
        start=s.index('window.A4SupabaseFetch=async function')
        end=s.index("window.addEventListener('DOMContentLoaded'",start)
        s=s[:start]+"""window.A4SupabaseFetch=async function(input,init){
  const request=new Request(input,init);
  const target=new URL(request.url);
  if(target.origin!==location.origin)throw new Error('STAGING_ORIGIN_BLOCKED');
  if(request.method==='POST'&&target.pathname==='/rest/v1/rpc/record_pos_sale'){
    const payload=await request.clone().json();
    if(!Object.prototype.hasOwnProperty.call(payload,'p_order_id'))payload.p_order_id=null;
    target.pathname='/rest/v1/rpc/record_pos_sale_v2';
    return fetch(new Request(target.href,request),{body:JSON.stringify(payload)});
  }
  return fetch(request);
};
\n"""+s[end:]
    guard = """(function(){
  const original=window.fetch.bind(window);
  window.fetch=function(input,init){
    let req;
    try{req=new Request(input,init)}catch(error){return Promise.reject(error)}
    if(new URL(req.url).origin!==location.origin)return Promise.reject(new Error('STAGING_ORIGIN_BLOCKED'));
    return original(req,{redirect:'error'});
  };
})();
"""
    s=guard+s
    # Prevent any remaining known cloud routes in generated config.
    if re.search(r'(?:supabase\.co|onrender\.com|api\.a4print-hub\.ru)',s):
        raise ValueError('Cloud endpoint remains in generated config')
    return "if(location.origin!=="+json.dumps(host)+")throw new Error('STAGING_WRONG_ORIGIN');\n"+s

def main():
    p=argparse.ArgumentParser()
    p.add_argument('--source', required=True,type=Path)
    p.add_argument('--output', required=True,type=Path)
    p.add_argument('--origin',required=True)
    p.add_argument('--public-key-file', required=True,type=Path)
    a=p.parse_args()
    src=a.source.resolve(); out=a.output.resolve()
    if out==src or src in out.parents: raise SystemExit('Output must be outside source checkout')
    if out.exists(): raise SystemExit('Use a new empty output path')
    host=origin(a.origin); key=public_key(a.public_key_file.read_text().strip())
    result={}
    for m in ('admin','kassa'):
        result[m]=transform((src/m/'config.js').read_text(),m,host,key)
    out.mkdir(mode=0o700,parents=True)
    for m,s in result.items():
        (out/m).mkdir()
        (out/m/'config.js').write_text(s)
    print('Generated staging config overlays only. No deployment. Enforce network isolation and CSP before use.')

if __name__=='__main__': main()
