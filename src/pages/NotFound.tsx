import { Link } from "react-router-dom";
import { Page } from "@/components/layout/Page";

const NotFound = () => (
  <Page title="Page not found">
    <Link to="/" className="text-brand underline underline-offset-4">
      Go to the start page
    </Link>
  </Page>
);

export default NotFound;
