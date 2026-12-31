import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-md px-5 py-24">
      <h1 className="text-2xl font-semibold">This page does not exist</h1>
      <p className="mt-2 text-muted">
        It may have been deleted, or it belongs to another workspace.
      </p>
      <Link href="/overview" className="link mt-5 inline-block">
        Go to the overview
      </Link>
    </main>
  );
}
