const credentials = {username:'roam-test',password:'test-only-roadtrip-password'};
async function signIn(request) {
  const session=await (await request.get('/api/auth/session')).json();
  const response=await request.post('/api/auth/login',{data:credentials,headers:{'X-CSRF-TOKEN':session.csrfToken}});
  if (!response.ok()) throw new Error(`Test sign-in failed (${response.status()})`);
}
module.exports={signIn,credentials};
