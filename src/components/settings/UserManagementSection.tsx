import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { UserPlus, Trash as Trash2, Shield, Key, Eye, EyeSlash as EyeOff, Envelope as Mail, CheckCircle as CheckCircle2, XCircle, ArrowsClockwise as RefreshCw, Copy, UserCircle as UserCheck, UserMinus as UserX, Users, Clock } from "@phosphor-icons/react";
import { useLanguage } from "@/contexts/LanguageContext";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { useProfile } from "@/hooks/useProfile";
import { supabase } from "@/integrations/supabase/client";
import { format } from "date-fns";

interface UserProfile {
  id: string;
  user_id: string;
  email: string;
  full_name: string;
  username?: string;
  position?: string;
  created_at: string;
  role?: 'admin' | 'siem_manager';
  email_verified?: boolean;
}

export function UserManagementSection() {
  const { t } = useLanguage();
  const { isAdmin } = useAuth();
  const { toast } = useToast();
  const { changeRole, loading: profileLoading } = useProfile();
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(false);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [founderUserId, setFounderUserId] = useState<string>("");
  const [orgInfo, setOrgInfo] = useState<{ siem_id: string; join_password: string } | null>(null);
  const [joinRequests, setJoinRequests] = useState<any[]>([]);
  const [showJoinPassword, setShowJoinPassword] = useState(false);
  const [formData, setFormData] = useState({
    full_name: "",
    email: "",
    position: "",
    password: "",
    confirmPassword: ""
  });
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState<UserProfile | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmNewPassword, setShowConfirmNewPassword] = useState(false);

  useEffect(() => {
    if (isAdmin) {
      loadUsers();
      loadOrgInfo();
      loadJoinRequests();
    }
  }, [isAdmin]);

  const getPasswordStrength = (password: string) => {
    let strength = 0;
    const checks = {
      length: password.length >= 8,
      lowercase: /[a-z]/.test(password),
      uppercase: /[A-Z]/.test(password),
      number: /\d/.test(password),
      special: /[!@#$%^&*(),.?":{}|<>]/.test(password)
    };
    if (checks.length) strength++;
    if (checks.lowercase) strength++;
    if (checks.uppercase) strength++;
    if (checks.number) strength++;
    if (checks.special) strength++;
    return {
      score: strength,
      text: strength < 2 ? t('um.pw_weak') : strength < 4 ? t('um.pw_medium') : t('um.pw_strong'),
      color: strength < 2 ? "text-destructive" : strength < 4 ? "text-warning" : "text-success",
      checks
    };
  };

  const getPasswordRequirements = (password: string) => {
    const { checks } = getPasswordStrength(password);
    return [
      { met: checks.length, text: t('um.pw_min_8') },
      { met: checks.lowercase, text: t('um.pw_lowercase') },
      { met: checks.uppercase, text: t('um.pw_uppercase') },
      { met: checks.number, text: t('um.pw_number') },
      { met: checks.special, text: t('um.pw_special') }
    ];
  };

  const loadUsers = async () => {
    setLoading(true);
    try {
      const { data: userData } = await supabase.auth.getUser();
      if (!userData.user) return;

      const { data: currentProfile } = await supabase
        .from('profiles')
        .select('organization_id')
        .eq('user_id', userData.user.id)
        .maybeSingle();

      if (!currentProfile?.organization_id) return;

      // Fundador desde la columna explícita; si está vacía, el miembro más antiguo.
      const { data: orgFounder } = await supabase
        .from('organizations')
        .select('founder_user_id')
        .eq('id', currentProfile.organization_id)
        .maybeSingle();

      if (orgFounder?.founder_user_id) {
        setFounderUserId(orgFounder.founder_user_id);
      } else {
        const { data: founder } = await supabase
          .from('profiles')
          .select('user_id')
          .eq('organization_id', currentProfile.organization_id)
          .order('created_at', { ascending: true })
          .limit(1)
          .maybeSingle();
        if (founder) setFounderUserId(founder.user_id);
      }

      const { data: profiles, error: profilesError } = await supabase
        .from('profiles')
        .select('id, user_id, email, full_name, username, position, created_at, email_verified')
        .eq('organization_id', currentProfile.organization_id)
        .order('created_at', { ascending: false });

      if (profilesError) throw profilesError;

      const userIds = profiles?.map(p => p.user_id) || [];
      let roles: any[] = [];
      if (userIds.length > 0) {
        const { data: rolesData } = await supabase
          .from('user_roles')
          .select('user_id, role')
          .in('user_id', userIds);
        roles = rolesData || [];
      }

      const mappedUsers = (profiles || []).map(profile => {
        const userRole = roles.find(r => r.user_id === profile.user_id);
        const role = userRole?.role || 'siem_manager';
        return {
          ...profile,
          role: (role === 'user' ? 'siem_manager' : role) as 'admin' | 'siem_manager',
        };
      });

      setUsers(mappedUsers);
    } catch (error) {
      console.error('Error loading users:', error);
      toast({ title: t('common.error'), description: t('um.load_users_error'), variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const loadOrgInfo = async () => {
    try {
      const { data: userData } = await supabase.auth.getUser();
      if (!userData.user) return;
      const { data: profile } = await supabase.from('profiles').select('organization_id').eq('user_id', userData.user.id).maybeSingle();
      if (!profile?.organization_id) return;
      const { data: org } = await supabase.from('organizations').select('siem_id, join_password').eq('id', profile.organization_id).maybeSingle();
      if (org) setOrgInfo(org as any);
    } catch (e) { console.error('Error loading org info:', e); }
  };

  const loadJoinRequests = async () => {
    try {
      const { data, error } = await supabase.functions.invoke('manage-join-request', {
        body: { action: 'list' }
      });
      if (error) throw error;
      setJoinRequests(data?.requests || []);
    } catch (e) { console.error('Error loading join requests:', e); }
  };

  const handleJoinRequest = async (requestId: string, action: 'approve' | 'deny') => {
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('manage-join-request', {
        body: { request_id: requestId, action }
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      toast({ title: action === 'approve' ? t('um.user_approved') : t('um.request_denied') });
      loadJoinRequests();
      loadUsers();
    } catch (err: any) {
      toast({ title: t('common.error'), description: err.message, variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  const handleRegeneratePassword = async () => {
    try {
      const { data: userData } = await supabase.auth.getUser();
      if (!userData.user) return;
      const { data: profile } = await supabase.from('profiles').select('organization_id').eq('user_id', userData.user.id).maybeSingle();
      if (!profile?.organization_id) return;
      const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
      const bytes = new Uint8Array(10);
      crypto.getRandomValues(bytes);
      const newPw = Array.from(bytes).map(b => chars[b % 36]).join('');
      await supabase.from('organizations').update({ join_password: newPw } as any).eq('id', profile.organization_id);
      setOrgInfo(prev => prev ? { ...prev, join_password: newPw } : null);
      toast({ title: t('um.password_regenerated'), description: t('um.new_users_must_use') });
    } catch (e: any) {
      toast({ title: t('common.error'), description: e.message, variant: 'destructive' });
    }
  };

  const handleCreateUser = async () => {
    if (!formData.full_name || !formData.email || !formData.password) {
      toast({ title: t('um.fields_incomplete'), description: t('um.name_email_pw_required'), variant: "destructive" });
      return;
    }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(formData.email)) {
      toast({ title: t('um.invalid_email'), description: t('um.enter_valid_email'), variant: "destructive" });
      return;
    }
    if (formData.password !== formData.confirmPassword) {
      toast({ title: t('um.passwords_mismatch'), variant: "destructive" });
      return;
    }
    const passwordValidation = getPasswordStrength(formData.password);
    if (passwordValidation.score < 3) {
      toast({ title: t('um.weak_password'), description: t('um.pw_must_meet_reqs'), variant: "destructive" });
      return;
    }
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('create-team-member', {
        body: {
          full_name: formData.full_name,
          email: formData.email,
          password: formData.password,
          position: formData.position || undefined,
        }
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      const emailSent = data?.email_sent;
      toast({
        title: t('um.user_created'),
        description: emailSent 
          ? t('um.verification_sent_to').replace('{email}', formData.email)
          : t('um.contact_user_verify').replace('{name}', formData.full_name)
      });
      setFormData({ full_name: "", email: "", position: "", password: "", confirmPassword: "" });
      setCreateDialogOpen(false);
      loadUsers();
    } catch (error: any) {
      toast({ title: t('um.create_error'), description: error.message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const handleKickUser = async (userId: string, userName: string) => {
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('delete-user', {
        body: { targetUserId: userId, action: 'kick' }
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      toast({ title: t('um.user_kicked'), description: `${userName} ${t('um.user_kicked_desc')}` });
      loadUsers();
    } catch (error: any) {
      toast({ title: t('common.error'), description: error.message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const handleRoleChange = async (targetUserId: string, newRole: 'admin' | 'siem_manager', userName: string) => {
    const { error } = await changeRole(targetUserId, newRole);
    if (error) {
      toast({ title: t('um.role_change_error'), description: error.message, variant: "destructive" });
    } else {
      toast({ title: t('um.role_updated'), description: `${userName} ${t('um.now_is')} ${newRole === 'admin' ? t('um.administrator') : 'SIEM Manager'}` });
      loadUsers();
    }
  };

  const handleOpenPasswordDialog = (user: UserProfile) => {
    setSelectedUser(user);
    setNewPassword("");
    setConfirmNewPassword("");
    setPasswordDialogOpen(true);
  };

  const handleChangePassword = async () => {
    if (!selectedUser) return;
    if (!newPassword || !confirmNewPassword) {
      toast({ title: t('um.fields_incomplete'), description: t('um.complete_both_fields'), variant: "destructive" });
      return;
    }
    if (newPassword !== confirmNewPassword) {
      toast({ title: t('um.passwords_mismatch'), variant: "destructive" });
      return;
    }
    const passwordValidation = getPasswordStrength(newPassword);
    if (passwordValidation.score < 3) {
      toast({ title: t('um.weak_password'), description: t('um.pw_must_meet_3'), variant: "destructive" });
      return;
    }
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('admin-update-password', {
        body: { target_user_id: selectedUser.user_id, new_password: newPassword }
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      toast({ title: t('um.password_updated'), description: t('um.password_of_changed').replace('{name}', selectedUser.full_name || selectedUser.email) });
      setPasswordDialogOpen(false);
      setNewPassword("");
      setConfirmNewPassword("");
    } catch (error: any) {
      toast({ title: t('um.change_pw_error'), description: error.message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const PasswordStrengthIndicator = ({ password }: { password: string }) => {
    if (!password) return null;
    const strength = getPasswordStrength(password);
    return (
      <div className="space-y-2 mt-2">
        <div className="flex items-center gap-2">
          <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${strength.score < 2 ? "bg-destructive" : strength.score < 4 ? "bg-amber-500" : "bg-emerald-500"}`}
              style={{ width: `${(strength.score / 5) * 100}%` }}
            />
          </div>
          <span className={`text-xs font-medium ${strength.color}`}>{strength.text}</span>
        </div>
        <div className="grid grid-cols-1 gap-0.5">
          {getPasswordRequirements(password).map((req, index) => (
            <div key={index} className="flex items-center gap-1.5 text-xs">
              {req.met ? <CheckCircle2 className="h-3 w-3 text-emerald-500" /> : <XCircle className="h-3 w-3 text-muted-foreground/50" />}
              <span className={req.met ? "text-emerald-600" : "text-muted-foreground"}>{req.text}</span>
            </div>
          ))}
        </div>
      </div>
    );
  };

  if (!isAdmin) {
    return (
      <Card className="border-destructive/30 bg-destructive/5">
        <CardContent className="pt-6">
          <div className="flex items-center gap-3 justify-center">
            <Shield className="h-5 w-5 text-destructive" />
            <p className="text-muted-foreground">
              {t('um.admin_only')}
            </p>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">

      {/* Pending Join Requests */}
      {joinRequests.length > 0 && (
        <Card className="border-amber-500/30 bg-amber-500/5">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <div className="h-2 w-2 rounded-full bg-warning" />
              {t('um.pending_requests')}
              <Badge variant="secondary" className="ml-auto text-xs">
                {joinRequests.length}
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {joinRequests.map((req: any) => (
              <div key={req.id} className="flex items-center justify-between p-3 rounded-lg bg-background border">
                <div className="flex items-center gap-3">
                  <div className="h-9 w-9 rounded-full bg-amber-500/10 flex items-center justify-center">
                    <UserPlus className="h-4 w-4 text-amber-600" />
                  </div>
                  <div>
                    <p className="font-medium text-sm">{req.profile?.full_name || t('um.no_name')}</p>
                    <p className="text-xs text-muted-foreground flex items-center gap-1">
                      <Mail className="h-3 w-3" />
                      {req.profile?.email || t('um.no_email')}
                      <span className="mx-1">·</span>
                      <Clock className="h-3 w-3" />
                      {format(new Date(req.created_at), 'dd/MM/yyyy HH:mm')}
                    </p>
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => handleJoinRequest(req.id, 'approve')} disabled={loading} className="gap-1.5">
                    <UserCheck className="h-3.5 w-3.5" /> {t('um.accept')}
                  </Button>
                  <Button size="sm" variant="ghost" className="gap-1.5 text-destructive hover:text-destructive" onClick={() => handleJoinRequest(req.id, 'deny')} disabled={loading}>
                    <UserX className="h-3.5 w-3.5" /> {t('um.deny')}
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Credentials Card */}
      {orgInfo && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base flex items-center gap-2">
                  <Shield className="h-4 w-4 text-primary" />
                  {t('um.access_credentials')}
                </CardTitle>
              </div>
              <Dialog open={createDialogOpen} onOpenChange={setCreateDialogOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" className="gap-2">
                    <UserPlus className="h-4 w-4" />
                    {t('um.add_member')}
                  </Button>
                </DialogTrigger>
                <DialogContent className="sm:max-w-[460px]">
                  <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                      <UserPlus className="h-5 w-5 text-primary" />
                      {t('um.add_team_member')}
                    </DialogTitle>
                    <DialogDescription>
                      {t('um.verification_email_sent')}
                    </DialogDescription>
                  </DialogHeader>
                  <div className="grid gap-4 py-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="full_name">{t('um.full_name')}</Label>
                      <Input id="full_name" value={formData.full_name} onChange={e => setFormData({ ...formData, full_name: e.target.value })} placeholder="John Doe" />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="email">{t('um.corporate_email')}</Label>
                      <Input id="email" type="email" value={formData.email} onChange={e => setFormData({ ...formData, email: e.target.value })} placeholder="admin@company.example" />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="position">{t('um.position_optional')}</Label>
                      <Input id="position" value={formData.position} onChange={e => setFormData({ ...formData, position: e.target.value })} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="password">{t('um.temp_password')}</Label>
                      <div className="relative">
                        <Input id="password" type={showPassword ? "text" : "password"} value={formData.password} onChange={e => setFormData({ ...formData, password: e.target.value })} placeholder="••••••••" />
                        <button type="button" className="absolute right-3 top-1/2 -translate-y-1/2" onClick={() => setShowPassword(!showPassword)}>
                          {showPassword ? <EyeOff className="h-4 w-4 text-muted-foreground" /> : <Eye className="h-4 w-4 text-muted-foreground" />}
                        </button>
                      </div>
                      <PasswordStrengthIndicator password={formData.password} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="confirmPassword">{t('um.confirm_password')}</Label>
                      <div className="relative">
                        <Input id="confirmPassword" type={showConfirmPassword ? "text" : "password"} value={formData.confirmPassword} onChange={e => setFormData({ ...formData, confirmPassword: e.target.value })} placeholder="••••••••" />
                        <button type="button" className="absolute right-3 top-1/2 -translate-y-1/2" onClick={() => setShowConfirmPassword(!showConfirmPassword)}>
                          {showConfirmPassword ? <EyeOff className="h-4 w-4 text-muted-foreground" /> : <Eye className="h-4 w-4 text-muted-foreground" />}
                        </button>
                      </div>
                    </div>
                  </div>
                  <DialogFooter>
                    <Button variant="outline" onClick={() => setCreateDialogOpen(false)}>{t('um.cancel')}</Button>
                    <Button onClick={handleCreateUser} disabled={loading}>
                      {loading ? t('um.creating') : t('um.create_member')}
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </div>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-6">
              <div className="space-y-1">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">SIEM ID</p>
                <div className="flex items-center gap-1.5">
                  <code className="bg-muted px-3 py-1.5 rounded-md font-mono text-sm font-semibold">{orgInfo.siem_id}</code>
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => { navigator.clipboard.writeText(orgInfo.siem_id); toast({ title: t('um.copied') }); }}>
                    <Copy className="h-3 w-3" />
                  </Button>
                </div>
              </div>
              <div className="space-y-1">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">{t('um.password_label')}</p>
                <div className="flex items-center gap-1.5">
                  <code className="bg-muted px-3 py-1.5 rounded-md font-mono text-sm">
                    {showJoinPassword ? orgInfo.join_password : '••••••••••'}
                  </code>
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setShowJoinPassword(!showJoinPassword)}>
                    {showJoinPassword ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => { navigator.clipboard.writeText(orgInfo.join_password); toast({ title: t('um.copied') }); }}>
                    <Copy className="h-3 w-3" />
                  </Button>
                  <Button variant="ghost" size="sm" onClick={handleRegeneratePassword} className="text-xs gap-1 h-7">
                    <RefreshCw className="h-3 w-3" /> {t('um.regenerate')}
                  </Button>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Team Members */}
      <Card>
        <CardHeader className="pb-4">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <Users className="h-4 w-4 text-muted-foreground" />
                {t('um.team_members')}
                {users.length > 0 && (
                  <Badge variant="secondary" className="text-xs font-normal">{users.length}</Badge>
                )}
              </CardTitle>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingSpinner message={t('um.loading')} size="sm" />
          ) : users.length === 0 ? (
            <div className="text-center py-12">
              <Users className="h-10 w-10 text-muted-foreground/30 mx-auto mb-3" />
              <p className="text-muted-foreground text-sm">{t('um.no_team_members')}</p>
              <p className="text-xs text-muted-foreground/70 mt-1">{t('um.add_members_to_start')}</p>
            </div>
          ) : (
            <div className="space-y-2">
              {users.map((user) => {
                const isFounder = user.user_id === founderUserId;
                const displayEmail = user.email && !user.email.endsWith('.siem.local') ? user.email : null;
                
                return (
                  <div key={user.id} className="flex items-center gap-4 p-3 rounded-lg border bg-card hover:bg-muted/30 transition-colors">
                    <div className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
                      <span className="text-sm font-semibold text-primary">
                        {(user.full_name || user.email || '?')[0].toUpperCase()}
                      </span>
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-sm truncate">{user.full_name || user.username || '-'}</span>
                        {isFounder && (
                          <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-primary/30 text-primary">
                            {t('um.founder')}
                          </Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-2 mt-0.5">
                        {displayEmail && (
                          <span className="text-xs text-muted-foreground truncate">{displayEmail}</span>
                        )}
                        {user.position && (
                          <>
                            {displayEmail && <span className="text-muted-foreground/40">·</span>}
                            <span className="text-xs text-muted-foreground">{user.position}</span>
                          </>
                        )}
                        <span className="text-muted-foreground/40">·</span>
                        <span className="text-xs text-muted-foreground">{format(new Date(user.created_at), 'dd/MM/yyyy')}</span>
                      </div>
                    </div>

                    <div className="flex-shrink-0">
                      {isFounder ? (
                        <Badge className="bg-primary/10 text-primary border-primary/20 hover:bg-primary/10">{t('um.administrator')}</Badge>
                      ) : (
                        <Select
                          value={user.role || 'siem_manager'}
                          onValueChange={(value) => handleRoleChange(user.user_id, value as 'admin' | 'siem_manager', user.full_name || user.email)}
                          disabled={profileLoading}
                        >
                          <SelectTrigger className="w-[150px] h-8 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="siem_manager">SIEM Manager</SelectItem>
                            <SelectItem value="admin">{t('um.administrator')}</SelectItem>
                          </SelectContent>
                        </Select>
                      )}
                    </div>

                    <div className="flex items-center gap-1 flex-shrink-0">
                      {isFounder ? (
                        <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground/30 cursor-not-allowed" disabled>
                          <UserX className="h-3.5 w-3.5" />
                        </Button>
                      ) : (
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive/70 hover:text-destructive">
                              <UserX className="h-3.5 w-3.5" />
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>{t('um.kick_user')}</AlertDialogTitle>
                              <AlertDialogDescription>
                                {user.full_name || user.email} {t('um.kick_user_desc')}
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>{t('um.cancel')}</AlertDialogCancel>
                              <AlertDialogAction
                                onClick={() => handleKickUser(user.user_id, user.full_name || user.email)}
                                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                              >
                                {t('um.kick')}
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Password Change Dialog */}
      <Dialog open={passwordDialogOpen} onOpenChange={setPasswordDialogOpen}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle>{t('um.change_password')}</DialogTitle>
            <DialogDescription>
              {t('um.new_password_for')} {selectedUser?.full_name || selectedUser?.email}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="space-y-1.5">
              <Label htmlFor="newPassword">{t('um.new_password')}</Label>
              <div className="relative">
                <Input id="newPassword" type={showNewPassword ? "text" : "password"} value={newPassword} onChange={e => setNewPassword(e.target.value)} placeholder="••••••••" />
                <button type="button" className="absolute right-3 top-1/2 -translate-y-1/2" onClick={() => setShowNewPassword(!showNewPassword)}>
                  {showNewPassword ? <EyeOff className="h-4 w-4 text-muted-foreground" /> : <Eye className="h-4 w-4 text-muted-foreground" />}
                </button>
              </div>
              <PasswordStrengthIndicator password={newPassword} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="confirmNewPassword">{t('um.confirm_new_password')}</Label>
              <div className="relative">
                <Input id="confirmNewPassword" type={showConfirmNewPassword ? "text" : "password"} value={confirmNewPassword} onChange={e => setConfirmNewPassword(e.target.value)} placeholder="••••••••" />
                <button type="button" className="absolute right-3 top-1/2 -translate-y-1/2" onClick={() => setShowConfirmNewPassword(!showConfirmNewPassword)}>
                  {showConfirmNewPassword ? <EyeOff className="h-4 w-4 text-muted-foreground" /> : <Eye className="h-4 w-4 text-muted-foreground" />}
                </button>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPasswordDialogOpen(false)}>{t('um.cancel')}</Button>
            <Button onClick={handleChangePassword} disabled={loading}>
              {loading ? t('um.changing') : t('um.change_password')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
