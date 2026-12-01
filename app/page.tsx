import { redirect } from "next/navigation";

// middleware.ts sends signed-out visitors on to /login.
export default function Home() { redirect("/dashboard"); }
