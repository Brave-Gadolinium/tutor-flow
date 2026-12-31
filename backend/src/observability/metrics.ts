interface RequestSample {
  method: string;
  route: string;
  status: number;
  durationMs: number;
}

export class RequestMetrics {
  private requests = 0;
  private errors5xx = 0;
  private readonly byRoute = new Map<string, number>();

  record(sample: RequestSample): void {
    this.requests += 1;
    if (sample.status >= 500) this.errors5xx += 1;
    const key = `${sample.method} ${sample.route}`;
    this.byRoute.set(key, (this.byRoute.get(key) ?? 0) + 1);
  }

  snapshot() {
    return {
      requests: this.requests,
      errors5xx: this.errors5xx,
      byRoute: Object.fromEntries(this.byRoute.entries()),
    };
  }
}
