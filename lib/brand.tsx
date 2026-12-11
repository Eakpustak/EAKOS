import Image from "next/image";
import mark from "@/assets/brand-mark.png";
import logo from "@/assets/logo.png";

/**
 * The EAK PUSTAK logo (template-logo.png). Imported statically, so it is served from /_next/static, which the sign-in
 * middleware lets through: the sign-in page shows it before anyone is signed in.
 */
export function BrandMark() {
  return <Image src={mark} alt="" aria-hidden="true" className="brand-mark" width={34} height={34} priority />;
}

/** Full logo on a white plate (its lettering is navy and grey, so it needs a light background in both themes). */
export function LogoPlate() {
  return <div className="logo-plate"><Image src={logo} alt="EAK PUSTAK — Read Anywhere, Anytime" width={240} height={Math.round((240 * logo.height) / logo.width)} priority /></div>;
}
