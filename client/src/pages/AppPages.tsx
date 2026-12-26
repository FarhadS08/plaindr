import { Route, Switch } from "wouter";
import History from "./History";
import Profile from "./Profile";
import Dashboard from "./Dashboard";
import Chat from "./Chat";
import Policies from "./Policies";
import PolicyDetail from "./PolicyDetail";
import DiffDetail from "./DiffDetail";
import Diffs from "./Diffs";
import Library from "./Library";
import OrgOverview from "./org/OrgOverview";
import OrgMembers from "./org/OrgMembers";
import OrgInvites from "./org/OrgInvites";
import OrgProfile from "./org/OrgProfile";
import OrgSettings from "./org/OrgSettings";
import InviteAccept from "./InviteAccept";
import NotFound from "./NotFound";

/**
 * Every page behind the sign-in, plus "not found". They are one download, so
 * moving between them doesn't wait for the network.
 */
export default function AppPages() {
  return (
    <Switch>
      <Route path={"/history"} component={History} />
      <Route path={"/profile"} component={Profile} />
      <Route path={"/dashboard"} component={Dashboard} />
      <Route path={"/dashboard/chat"} component={Chat} />
      <Route path={"/dashboard/library"} component={Library} />
      <Route path={"/dashboard/policies"} component={Policies} />
      <Route path={"/dashboard/policies/:sourceUrlEncoded"} component={PolicyDetail} />
      <Route path={"/dashboard/diffs"} component={Diffs} />
      <Route path={"/dashboard/diffs/:id"} component={DiffDetail} />
      <Route path={"/org"} component={OrgOverview} />
      <Route path={"/org/members"} component={OrgMembers} />
      <Route path={"/org/invites"} component={OrgInvites} />
      <Route path={"/org/profile"} component={OrgProfile} />
      <Route path={"/org/settings"} component={OrgSettings} />
      <Route path={"/invite/:code"} component={InviteAccept} />
      <Route path={"/404"} component={NotFound} />
      <Route component={NotFound} />
    </Switch>
  );
}
