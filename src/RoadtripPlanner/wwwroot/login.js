const form = document.getElementById('login-form');
const button = document.getElementById('login-submit');
const error = document.getElementById('login-error');
let csrfToken;
function showError(message) { error.textContent = message; error.hidden = false; }
async function session() {
  const response = await fetch('/api/auth/session',{cache:'no-store'});
  if (!response.ok) throw new Error('Could not connect to Roam. Reload this page to try again.');
  const data = await response.json(); csrfToken = data.csrfToken;
  if (data.authenticated) { location.replace('/'); return; }
  button.disabled = false;
}
form.addEventListener('submit',async e => {
  e.preventDefault(); if (!csrfToken) return;
  button.disabled = true; error.hidden = true;
  try {
    const response = await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-TOKEN':csrfToken},
      body:JSON.stringify({username:document.getElementById('login-username').value,password:document.getElementById('login-password').value})});
    if (!response.ok) {
      showError(response.status === 429 ? 'Too many sign-in attempts. Wait a minute and try again.' : response.status === 401 ? 'Invalid username or password.' : 'Sign-in failed. Reload the page and try again.');
      return;
    }
    location.replace('/');
  } catch { showError('Could not connect to Roam. Try again shortly.'); }
  finally { button.disabled = false; }
});
session().catch(e=>showError(e.message));
