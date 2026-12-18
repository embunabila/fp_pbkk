(async () => {
  const user = await Api.init();
  if (user) return location.replace('/');

  const form = document.getElementById('login-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = form.querySelector('button');
    UI.busy(button, true);
    UI.hideError();
    try {
      await Api.login(form.email.value, form.password.value);
      // Only same-site paths, to avoid an open redirect.
      const next = new URLSearchParams(location.search).get('next');
      location.href = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
    } catch (err) {
      UI.showError(err.status === 401 ? 'Email atau password salah.' : err.message);
    } finally {
      UI.busy(button, false);
    }
  });
})();