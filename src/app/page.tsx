import { redirect } from "next/navigation";

// "/" is rewritten to /index.html (see next.config.ts). This is only a fallback.
export default function Home() {
  redirect("/index.html");
}
