(async () => {
  const user = await Api.init();
  if (user) return location.replace('/');

  const form = document.getElementById('register-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = form.querySelector('button');
    UI.busy(button, true);
    UI.hideError();

    const body = {
      name: form.name.value.trim(),
      email: form.email.value.trim(),
      organization: form.organization.value.trim(),
      password: form.password.value,
    };
    if (form.phone.value.trim()) body.phone = form.phone.value.trim();

    try {
      await Api.request('/auth/register', { method: 'POST', body, auth: false });
      await Api.login(body.email, body.password);
      location.href = '/';
    } catch (err) {
      UI.showError(err.status === 409 ? 'Email sudah terdaftar. Silakan masuk.' : err.message);
    } finally {
      UI.busy(button, false);
    }
  });
})();