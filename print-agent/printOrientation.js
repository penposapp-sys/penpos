export const getPrintOrientation = (jobType) => (
  String(jobType || '').trim().toLowerCase() === 'label' ? 'landscape' : 'portrait'
)
