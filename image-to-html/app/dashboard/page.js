import EmailRecreator from "@/components/EmailRecreator";

export default function Dashboard() {
  return (
    <>
      <div className="mb-8">
        <h1 className="text-3xl font-bold tracking-tight">Email to HTML</h1>
        <p className="mt-2 text-gray-500">
          Upload a screenshot of an email and get back email-safe HTML — table-based,
          inline-styled, ready to send.
        </p>
      </div>
      <EmailRecreator />
    </>
  );
}
