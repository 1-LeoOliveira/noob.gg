import { useEffect, useState } from "react";
import { DesktopView } from "./Desktop";
import { PhoneView } from "./Phone";

// /desktop = janela do app no PC (QR code e opcoes); o resto = celular.
export function App() {
  const [desktop] = useState(() => location.pathname === "/desktop");
  useEffect(() => {
    document.title = desktop ? "noob.gg no PC" : "noob.gg · controle";
  }, [desktop]);
  return desktop ? <DesktopView /> : <PhoneView />;
}
