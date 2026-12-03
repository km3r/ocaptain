export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-5 py-10">
      <p className="font-display text-2xl font-bold tracking-tight">ocaptain</p>
      {children}
    </main>
  );
}
