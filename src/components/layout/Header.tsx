import { BarChart3, Eye, Globe, LogOut, Radar, Settings, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/hooks/useAuth";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { cn } from "@/lib/utils";

const LINKS = [
  { to: "/", label: "Scan", icon: Eye },
  { to: "/domains", label: "Domains", icon: Globe },
  { to: "/dashboard", label: "Dashboard", icon: BarChart3 },
  { to: "/history", label: "History", icon: Radar },
];

export function Header() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();

  const handleSignOut = async () => {
    await signOut();
    navigate("/auth");
  };

  return (
    <header className="border-b border-border/50 bg-card/30 backdrop-blur-xs sticky top-0 z-50">
      <div className="container mx-auto px-6 py-4">
        <div className="flex items-center justify-between">
          <Link to="/" className="flex items-center gap-3">
            <Eye className="h-8 w-8 text-brand" aria-hidden="true" />
            <span>
              <span className="block text-xl font-bold font-mono tracking-tight">
                CYBER<span className="text-brand">EYE</span>
              </span>
              <span className="block text-xs text-muted-foreground font-mono">
                Subdomain discovery
              </span>
            </span>
          </Link>

          <div className="flex items-center gap-6">
            <nav aria-label="Main" className="hidden md:flex items-center gap-2">
              {LINKS.map(({ to, label, icon: Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  end
                  className={({ isActive }) =>
                    cn(
                      "transition-colors px-3 py-1.5 rounded-md border flex items-center gap-2 font-mono text-xs",
                      isActive
                        ? "bg-primary/15 text-brand border-primary/30 font-semibold"
                        : "border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/30"
                    )
                  }
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {label}
                </NavLink>
              ))}
            </nav>

            {user ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="gap-2"
                    aria-label={`Account menu: ${user.email}`}
                  >
                    <User className="h-4 w-4" />
                    <span className="hidden sm:inline text-xs font-mono truncate max-w-[120px]">
                      {user.email}
                    </span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  {LINKS.map(({ to, label, icon: Icon }) => (
                    <DropdownMenuItem key={to} className="md:hidden" onClick={() => navigate(to)}>
                      <Icon className="h-4 w-4 mr-2" />
                      {label}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuItem onClick={() => navigate("/settings")}>
                    <Settings className="h-4 w-4 mr-2" />
                    Settings
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={handleSignOut} className="text-destructive">
                    <LogOut className="h-4 w-4 mr-2" />
                    Sign Out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Button variant="cyber" size="sm" onClick={() => navigate("/auth")}>
                Sign In
              </Button>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
