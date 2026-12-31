import Link from "next/link";
import { Nav } from "@/components/nav";
import { Time } from "@/components/time";
import { signOutAction } from "@/lib/actions";
import { getWorkspace } from "@/lib/api";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const workspace = await getWorkspace();
  return (
    <>
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3">
          <Link href="/overview" className="font-semibold">
            {workspace.name}
          </Link>
          <Nav />
          <div className="ml-auto flex items-center gap-4 text-sm text-muted">
            {workspace.expiresAt && (
              <span className="hidden sm:inline">
                Deleted <Time at={workspace.expiresAt} />
              </span>
            )}
            <form action={signOutAction}>
              <button type="submit" className="hover:text-ink">
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-5 py-8">{children}</main>
    </>
  );
}
