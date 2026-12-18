(async () => {
  const home = (user) => (user.role === 'ADMIN' ? '/admin' : '/');

  const user = await Api.init();
  if (user) return location.replace(home(user));

  const form = document.getElementById('login-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = form.querySelector('button');
    UI.busy(button, true);
    UI.hideError();
    try {
      const loggedIn = await Api.login(form.email.value, form.password.value);
      // Only same-site paths, to avoid an open redirect.
      const next = new URLSearchParams(location.search).get('next');
      location.href = next && next.startsWith('/') && !next.startsWith('//') ? next : home(loggedIn);
    } catch (err) {
      UI.showError(err.status === 401 ? 'Email atau password salah.' : err.message);
    } finally {
      UI.busy(button, false);
    }
  });
})();