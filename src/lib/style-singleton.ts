import { useEffect } from "react";

/**
 * Takes the place of the package "react-style-singleton", which the dialogs use to stop the page
 * behind them from scrolling. That package adds a <style> element, which the content security
 * policy blocks. A constructed style sheet needs no exception in the policy.
 */
export function styleSingleton() {
  let users = 0;
  let sheet: CSSStyleSheet | undefined;
  return function Sheet({ styles, dynamic }: { styles: string; dynamic?: boolean }) {
    useEffect(() => {
      if (users++ === 0) {
        sheet = new CSSStyleSheet();
        sheet.replaceSync(styles);
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      }
      return () => {
        if (--users > 0) return;
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
      };
      // Like the package: a change of the styles counts only if the caller says so.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [styles && dynamic]);
    return null;
  };
}
