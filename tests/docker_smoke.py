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
page = client.open(base + '/')
version = page.headers['X-Roam-Frontend-Version']
assert version and '/app.js?v=' + version in page.read().decode()
script = client.open(base + '/app.js?v=' + version)
assert './planner.mjs?v=' + version in script.read().decode()
assert 'no-cache' in script.headers['Cache-Control']

if sys.argv[1] == 'create':
    ferry = {'fromKey': 'start', 'toKey': 'end', 'departure': '2027-06-01T14:00:00+02:00', 'arrival': '2027-06-02T10:00:00+02:00', 'checkInMinutes': 90, 'bookingReference': 'SMOKE-FERRY'}
    request('/api/trips', {'name': 'Container smoke test', 'stops': [], 'notes': '',
        'startLocation': {'name': 'Kiel', 'description': 'Port', 'latitude': 54.3, 'longitude': 10.1},
        'endLocation': {'name': 'Oslo', 'description': 'Port', 'latitude': 59.9, 'longitude': 10.7},
        'ferries': [ferry]}, session['csrfToken'])
    route = request('/api/route', {'points': [{'latitude': 54.3, 'longitude': 10.1}, {'latitude': 59.9, 'longitude': 10.7}],
        'ferries': [{'index': 0, 'departure': ferry['departure'], 'arrival': ferry['arrival'], 'checkInMinutes': 90}]}, session['csrfToken'])
    assert route['distanceKm'] == 0 and route['ferryHours'] == 20 and route['checkInHours'] == 1.5
    assert route['legs'][0]['mode'] == 'ferry'
    request('/api/trips', {'name': 'Route choice smoke test', 'stops': [{'id': '00000000-0000-0000-0000-000000000123', 'name': 'Maybe later', 'latitude': 50, 'longitude': 6, 'nights': 3, 'notes': 'Keep this idea', 'isTentative': True}], 'notes': '',
        'startLocation': {'name': 'Home', 'description': '', 'latitude': 52, 'longitude': 5},
        'endLocation': {'name': 'Finish', 'description': '', 'latitude': 48, 'longitude': 8},
        'legRoutes': [{'fromKey': 'start', 'toKey': 'end', 'preferences': {'optimization': 'shortest', 'avoidTolls': True, 'alternative': 1}}]}, session['csrfToken'])
    assert len(request('/api/travel-info')['countries']) == 6
    with open('/tmp/roam-smoke-cookie', 'w') as stream:
        stream.write(next(cookie.value for cookie in jar if cookie.name == 'Roam.Session'))
else:
    trip = next(trip for trip in request('/api/trips') if trip['name'] == 'Container smoke test')
    assert trip['ferries'][0]['bookingReference'] == 'SMOKE-FERRY'
    assert trip['ferries'][0]['checkInMinutes'] == 90
    choice = next(trip for trip in request('/api/trips') if trip['name'] == 'Route choice smoke test')
    assert choice['legRoutes'][0]['preferences']['alternative'] == 1
    assert choice['legRoutes'][0]['preferences']['avoidTolls'] is True
    assert choice['stops'][0]['isTentative'] is True
    assert choice['stops'][0]['notes'] == 'Keep this idea'
    assert choice['stops'][0]['nights'] == 3
    with open('/tmp/roam-smoke-cookie') as stream:
        old = urllib.request.Request(base + '/api/trips', headers={'Cookie': 'Roam.Session=' + stream.read()})
    try:
        urllib.request.urlopen(old)
        raise AssertionError('A session survived the container restart')
    except urllib.error.HTTPError as error:
        assert error.code == 401
print('Authenticated container and persistence checks passed')
