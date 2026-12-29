import React from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Warning as AlertTriangle, ArrowsClockwise as RefreshCw, House as Home, Bug } from "@phosphor-icons/react";
import { Button } from '@/components/ui/button';
import i18n from '@/i18n';

interface ErrorBoundaryState {
  hasError: boolean;
  error?: Error;
  errorInfo?: React.ErrorInfo;
}

interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallback?: React.ComponentType<{ error?: Error; resetError: () => void }>;
}

class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    console.error('ErrorBoundary caught an error:', error);
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('ErrorBoundary details:', {
      error: error.message,
      stack: error.stack,
      componentStack: errorInfo.componentStack
    });
    
    this.setState({ errorInfo });
  }

  resetError = () => {
    this.setState({ hasError: false, error: undefined, errorInfo: undefined });
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        const FallbackComponent = this.props.fallback;
        return <FallbackComponent error={this.state.error} resetError={this.resetError} />;
      }

      return (
        <div className="min-h-screen bg-background flex items-center justify-center p-6">
          <div className="text-center max-w-md space-y-6">
            {/* Icon */}
            <div className="flex justify-center">
              <div className="w-24 h-24 rounded-full bg-destructive/10 flex items-center justify-center">
                <Bug className="w-12 h-12 text-destructive" />
              </div>
            </div>

            {/* Error heading */}
            <div>
              <h1 className="text-6xl font-black text-destructive/20 leading-none select-none">500</h1>
              <h2 className="text-xl font-bold text-foreground mt-2">{i18n.t('errpage.app_error', { ns: 'common' })}</h2>
              <p className="text-sm text-muted-foreground mt-3">
                {i18n.t('errpage.app_error_desc', { ns: 'common' })}
              </p>
            </div>

            {/* Error details */}
            {this.state.error && (
              <Card className="border-destructive/20 bg-destructive/5">
                <CardContent className="p-4">
                  <div className="flex items-start gap-3">
                    <AlertTriangle className="w-4 h-4 text-destructive mt-0.5 shrink-0" />
                    <p className="text-xs font-mono text-muted-foreground break-all text-left">
                      {this.state.error.message}
                    </p>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Actions */}
            <div className="flex gap-3 justify-center">
              <Button 
                onClick={this.resetError} 
                variant="outline" 
                size="lg"
              >
                <RefreshCw className="w-4 h-4 mr-2" />
                {i18n.t('errpage.retry', { ns: 'common' })}
              </Button>
              <Button 
                onClick={() => window.location.href = '/'} 
                size="lg"
              >
                <Home className="w-4 h-4 mr-2" />
                {i18n.t('errpage.home', { ns: 'common' })}
              </Button>
            </div>

            <p className="text-xs text-muted-foreground/60">
              SIEM WordPress — {i18n.t('errpage.persists', { ns: 'common' })}{' '}
              <a
                href="https://github.com/M4nuTCP/SIEM-Wordpress-Core/issues"
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-2 hover:text-foreground"
              >
                {i18n.t('errpage.open_issue', { ns: 'common' })}
              </a>.
            </p>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
