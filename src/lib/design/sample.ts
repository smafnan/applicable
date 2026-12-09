/** A fictional person used for design previews and thumbnails. */
import { coverLetterSchema, resumeDocSchema, type CoverLetter, type ResumeDoc } from "../types";

export const SAMPLE_RESUME: ResumeDoc = resumeDocSchema.parse({
  contact: {
    fullName: "Maya Okonkwo",
    headline: "Senior Product Manager",
    email: "maya.okonkwo@example.com",
    phone: "+44 20 7946 0321",
    location: "London, UK",
    links: [{ label: "LinkedIn", url: "linkedin.com/in/mayaokonkwo" }],
  },
  summary:
    "Senior Product Manager with 8 years of experience shipping B2B SaaS products from discovery to scale. Leads cross-functional teams of up to 14, pairs customer research with data analysis, and has grown a payments product from launch to 40,000 monthly active users.",
  experience: [
    {
      id: "s-exp-1",
      title: "Senior Product Manager",
      company: "Lumen Pay",
      location: "London, UK",
      startDate: "Mar 2021",
      endDate: "Present",
      description: "",
      bullets: [
        "Own the roadmap for a payments platform used by 40,000 monthly active users across 6 markets.",
        "Led a cross-functional team of 14 to launch instant payouts, lifting activation by 18% in two quarters.",
        "Introduced A/B testing for onboarding, cutting time to first payment from 9 days to 4.",
        "Built the pricing strategy with finance and sales that raised average contract value by 12%.",
      ],
    },
    {
      id: "s-exp-2",
      title: "Product Manager",
      company: "Northbeam Software",
      location: "Manchester, UK",
      startDate: "Jun 2018",
      endDate: "Feb 2021",
      description: "",
      bullets: [
        "Managed the reporting suite for 1,200 business customers, from discovery to release.",
        "Ran 60 customer interviews that reshaped the dashboard and reduced support tickets by 25%.",
        "Defined product requirements and acceptance criteria with engineering in two-week agile sprints.",
      ],
    },
    {
      id: "s-exp-3",
      title: "Business Analyst",
      company: "Harcourt & Lane",
      location: "Leeds, UK",
      startDate: "Sep 2016",
      endDate: "May 2018",
      description: "",
      bullets: ["Mapped operational processes for retail clients and modelled savings of £1.1M in SQL and Excel.", "Presented findings and recommendations to director-level stakeholders."],
    },
  ],
  education: [
    { id: "s-edu-1", degree: "BSc", field: "Economics", institution: "University of Leeds", location: "Leeds, UK", startDate: "2013", endDate: "2016", details: ["First-class honours"] },
  ],
  skills: [
    { id: "s-sk-1", name: "Product", skills: ["Product strategy", "Roadmapping", "User research", "A/B testing", "Pricing"] },
    { id: "s-sk-2", name: "Data & tools", skills: ["SQL", "Amplitude", "Figma", "Jira", "Looker"] },
    { id: "s-sk-3", name: "Ways of working", skills: ["Agile", "Scrum", "Stakeholder management"] },
  ],
  certifications: [{ id: "s-cert-1", name: "Certified Scrum Product Owner", issuer: "Scrum Alliance", date: "2020", credentialId: "", url: "" }],
  languages: [
    { id: "s-lang-1", language: "English", proficiency: "Native" },
    { id: "s-lang-2", language: "French", proficiency: "Professional" },
  ],
});

export const SAMPLE_COVER_LETTER: CoverLetter = coverLetterSchema.parse({
  date: "9 December 2026",
  recipientName: "Daniel Whitaker",
  recipientTitle: "Head of Product",
  company: "Fernhill Systems",
  companyAddress: "",
  subject: "Application for Senior Product Manager",
  greeting: "Dear Mr Whitaker,",
  paragraphs: [
    "Fernhill's Senior Product Manager role asks for someone who can take a payments product from early traction to scale. That is the work I have led at Lumen Pay for the past five years, growing our platform to 40,000 monthly active users across 6 markets.",
    "Your posting stresses data-informed decisions and close work with engineering. At Lumen Pay I introduced A/B testing for onboarding, which cut time to first payment from 9 days to 4, and I led a cross-functional team of 14 to launch instant payouts, lifting activation by 18% in two quarters.",
    "I would welcome the chance to discuss how that experience could support Fernhill's next stage of growth.",
  ],
  closing: "Yours sincerely,",
  signature: "Maya Okonkwo",
});
