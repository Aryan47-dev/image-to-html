import EmailRecreator from "@/components/EmailRecreator";
import { logout } from "@/lib/actions";

export default function Dashboard() {
  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-12">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Email to HTML</h1>
          <p className="mt-2 mb-8 text-gray-500">
            Upload a screenshot of an email and get back email-safe HTML — table-based,
            inline-styled, ready to send.
          </p>
        </div>
        <form action={logout}>
          <button
            type="submit"
            className="whitespace-nowrap text-sm text-gray-500 hover:text-gray-900"
          >
            Log out
          </button>
        </form>
      </div>
      <EmailRecreator />
    </main>
  );
}
