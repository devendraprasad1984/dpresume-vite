"use client";
import Link from "next/link";
import {usePathname} from "next/navigation";

const stripTrailingSlash = (path = "/") => (path.length > 1 ? path.replace(/\/+$/, "") : path);

export const isActivePath = (pathname, to, end = false) => {
  const current = stripTrailingSlash(pathname ?? "/");
  const target = stripTrailingSlash(to);
  if (end || target === "/") return current === target;
  return current === target || current.startsWith(`${target}/`);
};

// next/link equivalent of react-router's NavLink: `className` and `style` may be
// functions receiving {isActive}.
const NavLink = ({to, end = false, className, style, children, ...rest}) => {
  const pathname = usePathname();
  const isActive = isActivePath(pathname, to, end);
  const resolve = (value) => (typeof value === "function" ? value({isActive}) : value);

  return <Link
    href={to}
    className={resolve(className)}
    style={resolve(style)}
    aria-current={isActive ? "page" : undefined}
    {...rest}
  >
    {children}
  </Link>;
};

export default NavLink;
