import { useContext } from "react";
import { AppContext } from "../context/AppContext";

/** The app's name as saved by the admin (Store Settings), for footers and printed text. */
export function useAppName(): string {
  const ctx = useContext(AppContext) as any;
  return (ctx?.config?.appName || "").trim() || "Unnati";
}

export default function AppName() {
  return <>{useAppName()}</>;
}
