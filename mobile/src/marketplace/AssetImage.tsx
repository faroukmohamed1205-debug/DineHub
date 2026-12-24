import { useState } from 'react';
import { Image, type ImageProps } from 'react-native';
import { apiOrigin } from '../api';
import { assetUrl } from './asset-url';

export function AssetImage({uri, ...props}: Pick<ImageProps, 'accessibilityLabel' | 'style'> & {uri: string}) {
  const url = assetUrl(uri, apiOrigin);
  const [failed, setFailed] = useState<string>();
  if (!url || failed === url) return null;
  return <Image {...props} key={url} source={{uri: url}} onError={() => setFailed(url)} />;
}
