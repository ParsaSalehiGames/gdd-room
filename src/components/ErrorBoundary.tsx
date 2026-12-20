import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface Props {
  resetKey?: string;
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Unexpected UI error',
    };
  }

  componentDidCatch(error: Error) {
    console.error('[GDD Room ErrorBoundary]', error);
  }

  componentDidUpdate(prevProps: Props) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false, message: '' });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="page-wrap" style={{ maxWidth: 640, margin: '48px auto', width: '100%' }}>
          <div className="panel-box" style={{ gap: 12, borderColor: 'var(--red)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--red)', fontWeight: 700 }}>
              <AlertTriangle size={18} /> This view hit an unexpected error
            </div>
            <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
              Your project files on disk are safe. Switch to another tab or click Retry below.
            </div>
            <pre className="git-output" style={{ margin: 0, maxHeight: 160 }}>
              {this.state.message}
            </pre>
            <div>
              <button
                className="btn primary sm"
                onClick={() => this.setState({ hasError: false, message: '' })}
              >
                <RotateCcw size={13} /> Retry View
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
