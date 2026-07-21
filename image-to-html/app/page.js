import EmailRecreator from "@/components/EmailRecreator";

export default function Home() {
  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-12">
      <h1 className="text-3xl font-bold tracking-tight">Email to HTML</h1>
      <p className="mt-2 mb-8 text-gray-500">
        Upload a screenshot of an email and get back email-safe HTML — table-based,
        inline-styled, ready to send.
      </p>
      <EmailRecreator />
    </main>
  );
}
