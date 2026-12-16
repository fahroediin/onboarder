import { useState, type FormEvent } from "react";
import { api, ApiClientError } from "../lib/api.ts";
import type { PublicUser } from "../lib/types.ts";

interface LoginPageProps {
  onSuccess: (user: PublicUser) => void;
}

export function LoginPage({ onSuccess }: LoginPageProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    setErrorMessage(null);
    if (!email.trim() || !password) {
      setErrorMessage("Email dan kata sandi wajib diisi.");
      return;
    }

    setSubmitting(true);
    try {
      const result = await api.login(email.trim(), password);
      onSuccess(result.user);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage("Gagal masuk ke sistem. Periksa koneksi Anda.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="login-wrap">
      <section className="panel login-card stack">
        <div>
          <h1>Onboarder</h1>
          <p className="field-hint">
            Masuk ke portal internal pengelolaan onboarding dan pencabutan akses
            perusahaan.
          </p>
        </div>

        {errorMessage && (
          <div className="alert alert-error" role="alert">
            {errorMessage}
          </div>
        )}

        <form className="stack" onSubmit={(e) => void handleSubmit(e)}>
          <div className="field">
            <label htmlFor="login-email">Email Kerja</label>
            <input
              id="login-email"
              type="email"
              autoComplete="username"
              placeholder="nama@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          <div className="field">
            <label htmlFor="login-password">Kata Sandi</label>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              placeholder="Masukkan kata sandi"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>

          <button type="submit" className="btn-primary" disabled={submitting}>
            {submitting ? "Memproses..." : "Masuk ke Portal"}
          </button>
        </form>
      </section>
    </main>
  );
}
