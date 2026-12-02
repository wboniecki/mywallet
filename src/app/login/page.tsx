import StatusForm from "@/components/StatusForm";
import { login } from "../actions";

export default function LoginPage() {
  return (
    <div className="panel login">
      <h1 style={{ marginBottom: 12 }}>Logowanie</h1>
      <StatusForm action={login} className="grid" submit="Zaloguj">
        <label className="span-all">
          Hasło
          <input id="password" name="password" type="password" autoFocus autoComplete="current-password" required />
        </label>
      </StatusForm>
    </div>
  );
}
