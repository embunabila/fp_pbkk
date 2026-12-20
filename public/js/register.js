(async () => {
  const user = await Api.init();
  if (user) return location.replace('/');

  // Label and format of the ID number follow the chosen category (same rules as the server).
  const ID_FIELD = {
    MAHASISWA: { label: 'NRP', pattern: '\\d{10}', hint: '10 digit angka, contoh: 5025221001' },
    DOSEN: { label: 'NIP / NPP', pattern: '\\d{8,20}', hint: '8 sampai 20 digit angka' },
    TENDIK: { label: 'NIP / NPP', pattern: '\\d{8,20}', hint: '8 sampai 20 digit angka' },
  };

  const form = document.getElementById('register-form');
  const idLabel = document.getElementById('id-label');
  const idHint = document.getElementById('id-hint');

  function updateIdField() {
    const field = ID_FIELD[form.userType.value];
    idLabel.textContent = field.label;
    idHint.textContent = field.hint;
    form.idNumber.pattern = field.pattern;
    form.idNumber.title = field.hint;
  }
  form.querySelectorAll('input[name="userType"]').forEach((radio) => radio.addEventListener('change', updateIdField));
  updateIdField();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = form.querySelector('button');
    UI.busy(button, true);
    UI.hideError();

    const body = {
      name: form.name.value.trim(),
      email: form.email.value.trim(),
      userType: form.userType.value,
      idNumber: form.idNumber.value.trim(),
      password: form.password.value,
    };
    if (form.phone.value.trim()) body.phone = form.phone.value.trim();

    try {
      await Api.request('/auth/register', { method: 'POST', body, auth: false });
      await Api.login(body.email, body.password);
      location.href = '/';
    } catch (err) {
      // 409 says whether the email or the ID number is already taken.
      UI.showError(err.message);
    } finally {
      UI.busy(button, false);
    }
  });
})();
