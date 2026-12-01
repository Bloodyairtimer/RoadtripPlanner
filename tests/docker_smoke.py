"""Exercise the real container with cookie auth and CSRF, before/after restart."""
import http.cookiejar
import json
import os
import sys
import urllib.error
import urllib.request

base = 'http://localhost:8088'

def anonymous_status(path):
    try:
        return urllib.request.urlopen(base + path).status
    except urllib.error.HTTPError as error:
        return error.code

assert anonymous_status('/api/trips') == 401
jar = http.cookiejar.CookieJar()
client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
def request(path, data=None, token=None):
    headers = {'Content-Type': 'application/json'}
    if token:
        headers['X-CSRF-TOKEN'] = token
    result = client.open(urllib.request.Request(base + path, data=json.dumps(data).encode() if data is not None else None, headers=headers))
    body = result.read()
    return json.loads(body) if body else None

session = request('/api/auth/session')
request('/api/auth/login', {'username': os.environ['SMOKE_USERNAME'], 'password': os.environ['SMOKE_PASSWORD']}, session['csrfToken'])
session = request('/api/auth/session')
assert session['authenticated']
if sys.argv[1] == 'create':
    request('/api/trips', {'name': 'Container smoke test', 'stops': [], 'notes': ''}, session['csrfToken'])
    with open('/tmp/roam-smoke-cookie', 'w') as stream:
        stream.write(next(cookie.value for cookie in jar if cookie.name == 'Roam.Session'))
else:
    assert any(trip['name'] == 'Container smoke test' for trip in request('/api/trips'))
    with open('/tmp/roam-smoke-cookie') as stream:
        old = urllib.request.Request(base + '/api/trips', headers={'Cookie': 'Roam.Session=' + stream.read()})
    try:
        urllib.request.urlopen(old)
        raise AssertionError('A session survived the container restart')
    except urllib.error.HTTPError as error:
        assert error.code == 401
print('Authenticated container and persistence checks passed')
