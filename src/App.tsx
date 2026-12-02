import { useEffect, useState } from "react";

import { RigProvider } from "./api/rig.js";
import { Header, type Route } from "./components/Header.js";
import { Checks } from "./screens/Checks.js";
import { Live } from "./screens/Live.js";
import { Setup } from "./screens/Setup.js";

const ROUTES: Route[] = ["setup", "checks", "live", "workflows"];
const current = (): Route => {
  const r = location.hash.replace(/^#\//, "") as Route;
  return ROUTES.includes(r) ? r : "live";
};

export function App() {
  const [route, setRoute] = useState<Route>(current);
  useEffect(() => {
    const on = () => setRoute(current());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return (
    <RigProvider>
      <div className="screen">
        <Header route={route} />
        {route === "setup" && <Setup />}
        {route === "checks" && <Checks />}
        {route === "live" && <Live />}
        {route === "workflows" && (
          <div className="body"><div className="empty">
            <h2 style={{ margin: 0 }}>Workflows</h2>
            <p className="muted" style={{ margin: 0 }}>The backend's workflow service is not built yet.</p>
          </div></div>
        )}
      </div>
    </RigProvider>
  );
}
