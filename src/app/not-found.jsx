import Link from "next/link";

export default function NotFound() {
  return <div className="col gap2">
    <h2 className="bold">Page not found</h2>
    <Link className="hyperlink" href="/">Go to home</Link>
  </div>;
}
