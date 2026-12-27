export interface JobMatch {
  id: string;
  title: string;
  company: string;
  matchScore: number;
  matchedRequirements: string[];
  missingRequirements: string[];
  applyUrl: string;
  sourceLabel: string;
}

export interface JobSearchLink {
  label: string;
  url: string;
  hint: string;
}

export interface JobRadarResponse {
  profile: {
    skills: string[];
    experience: string;
    education: string;
  };
  skillGap: string[];
  interviewQuestions: string[];
  jobs: JobMatch[];
  searchLinks?: JobSearchLink[];
}
